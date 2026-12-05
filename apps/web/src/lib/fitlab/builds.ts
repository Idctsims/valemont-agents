import "server-only";

import { createClient } from "@/lib/supabase/server";

import { nextSpot, type Placed } from "./board";
import type { BoardStart } from "@/components/fitlab/fit-board";
import type { ForBuild } from "@/components/fitlab/rack-add-link";

import { WORN, buildCandidates, buildableItems, effectiveChoices, type BuildRow, type Choice, type Effective } from "./build";
import { extractionDetail, type ExtractionDetail, type ExtractionItem } from "./data";
import type { Slot } from "./match";
import { rackPieces, type PieceCard } from "./rack";

// Builds' reads (Fit Lab 6.5, db/100), through the owner's session (RLS).

type DbRow = { item_id: number; piece_id: number | null; alternates: number[]; reason: string };

export type BuildRowView = {
  item: ExtractionItem;
  model: BuildRow;
  effective: Effective;
  /** Every Rack piece that may stand for this item (owned first), the model's choices among them. */
  options: PieceCard[];
};

export type BuildView = {
  id: number;
  extractionId: number;
  createdAt: string;
  detail: ExtractionDetail;
  rows: BuildRowView[];
};

/** A reference's inbox item and whether it is marked as a style reference now. */
export async function referenceState(extractionId: number, tests: boolean): Promise<{ inboxItemId: number | null; isRef: boolean; latestBuild: number | null }> {
  const supabase = await createClient();
  const { data: e } = await supabase.from("extractions").select("inbox_item_id, is_test").eq("id", extractionId).maybeSingle();
  if (!e || e.is_test !== tests) return { inboxItemId: null, isRef: false, latestBuild: null };
  const [{ data: ref }, { data: build }] = await Promise.all([
    e.inbox_item_id === null ? Promise.resolve({ data: null })
      : supabase.from("v_style_refs").select("inbox_item_id").eq("inbox_item_id", e.inbox_item_id).maybeSingle(),
    supabase.from("fit_builds").select("id").eq("extraction_id", extractionId).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return { inboxItemId: e.inbox_item_id, isRef: !!ref, latestBuild: build?.id ?? null };
}

/** The current references' extraction ids (the Inspo list's chip). */
export async function referenceExtractionIds(tests: boolean): Promise<Set<number>> {
  const supabase = await createClient();
  const { data } = await supabase.from("v_style_refs").select("extraction_id").eq("is_test", tests).limit(500);
  return new Set((data ?? []).map((r) => r.extraction_id).filter((x): x is number => x !== null));
}

export async function buildView(id: number, tests: boolean): Promise<BuildView | null> {
  const supabase = await createClient();
  const { data: b, error } = await supabase.from("fit_builds").select("id, extraction_id, rows, created_at, is_test").eq("id", id).maybeSingle();
  if (error) throw new Error(`build ${id}: ${error.message}`);
  if (!b || b.is_test !== tests) return null;
  const detail = await extractionDetail(b.extraction_id, tests);
  if (!detail) return null;
  const { data: choices, error: e2 } = await supabase.from("fit_build_choices").select("id, item_id, piece_id, excluded")
    .eq("build_id", id).order("id");
  if (e2) throw new Error(`build ${id} choices: ${e2.message}`);
  const model: BuildRow[] = (b.rows as DbRow[]).map((r) => ({ itemId: r.item_id, pieceId: r.piece_id, alternates: r.alternates ?? [], reason: r.reason ?? "" }));
  const eff = effectiveChoices(model, (choices ?? []) as Choice[]);
  const items = buildableItems(detail.items);
  const cands = buildCandidates(items, await rackPieces(tests));
  const byItem = new Map(items.map((i) => [i.id, i]));
  const effBy = new Map(eff.map((e) => [e.itemId, e]));
  return {
    id: b.id, extractionId: b.extraction_id, createdAt: b.created_at, detail,
    rows: model.filter((m) => byItem.has(m.itemId)).map((m) => ({
      item: byItem.get(m.itemId)!, model: m, effective: effBy.get(m.itemId)!, options: cands.get(m.itemId) ?? [],
    })),
  };
}

/** A Build row handed to the Rack's add form: its slot, kind and category, if the row is in that build. */
export async function buildItem(buildId: number, itemId: number, tests: boolean): Promise<ForBuild | null> {
  const supabase = await createClient();
  const { data: b } = await supabase.from("fit_builds").select("extraction_id, is_test").eq("id", buildId).maybeSingle();
  if (!b || b.is_test !== tests) return null;
  const { data: i } = await supabase.from("extraction_items").select("kind, category, slot")
    .eq("id", itemId).eq("extraction_id", b.extraction_id).maybeSingle();
  if (!i || !i.slot || !(WORN as readonly string[]).includes(i.kind)) return null;
  return { build: buildId, item: itemId, slot: i.slot as Slot, kind: i.kind as ForBuild["kind"], category: i.category };
}

/** A new board laid out with the build's chosen pieces (unticked rows left out), its reference
 *  beside the table to compare against (db/107). */
export async function boardStartFromBuild(id: number, tests: boolean): Promise<BoardStart | null> {
  const view = await buildView(id, tests);
  if (!view) return null;
  const layout: Placed[] = [];
  for (const r of view.rows) {
    if (!r.effective.excluded && r.effective.pieceId !== null) layout.push(nextSpot(layout, r.effective.pieceId));
  }
  const d = view.detail;
  const inspo = d.stored ? { id: view.extractionId, url: d.imageUrl, width: d.width, height: d.height } : null;
  return { fitId: null, name: "", occasion: [], season: [], layout, background: "surface-2", inspo };
}
