"use server";

import { refresh } from "next/cache";

import { Refusal, settle, type ActionResult } from "@/lib/action-result";
import { requireOwner } from "@/lib/auth";
import { structuredCall } from "@/lib/fitlab/ai-call";
import {
  buildCandidates,
  buildPrompt,
  buildSchema,
  buildableItems,
  needsModel,
  validateBuild,
} from "@/lib/fitlab/build";
import { extractionDetail } from "@/lib/fitlab/data";
import { fitlabMarker } from "@/lib/fitlab/marker";
import { rackPieces } from "@/lib/fitlab/rack";
import { currentStyleDna } from "@/lib/fitlab/style";
import { createClient } from "@/lib/supabase/server";

// Build a fit from a reference (Fit Lab 6.5, db/100; docs/fitlab_phase65.md §4).
// Each worn item of the reference is matched to a Rack piece in its slot
// (owned or want; owned first), or "nothing in your Rack". One Sonnet call
// when there is anything to choose between, none when the Rack has nothing in
// those slots. The model's picks are stored once; the owner's edits are new
// fit_build_choices rows. Nothing searches the shops here (Find is a tap).

async function tests(): Promise<boolean> {
  const m = await fitlabMarker();
  if (m.kind === "refused") throw new Refusal(`Test marker refused: ${m.reason}.`);
  return m.kind === "test";
}

export async function buildFromReference(input: { extractionId: number; again?: boolean }): Promise<ActionResult<{ buildId: number }>> {
  return settle(async () => {
    const owner = await requireOwner();
    const id = Number(input.extractionId);
    if (!Number.isSafeInteger(id) || id < 1) throw new Refusal("Unknown reference.");
    const isTest = await tests();
    const supabase = await createClient();
    if (!input.again) {
      const { data } = await supabase.from("fit_builds").select("id").eq("extraction_id", id).eq("is_test", isTest)
        .order("id", { ascending: false }).limit(1).maybeSingle();
      if (data) return { buildId: data.id as number };
    }
    const detail = await extractionDetail(id, isTest);
    if (!detail) throw new Refusal("Unknown reference.");
    const items = buildableItems(detail.items);
    if (items.length === 0) throw new Refusal("No clothing in this image to build from.");
    const cands = buildCandidates(items, await rackPieces(isTest));
    const dna = await currentStyleDna(isTest);

    let rows = validateBuild(null, items, cands);
    let model = "none";
    let usageId: number | null = null;
    if (needsModel(cands)) {
      const answer = await structuredCall({
        supabase, ownerId: owner.id, purpose: "fitlab_build", schema: buildSchema,
        messages: [{ role: "user", content: buildPrompt(items, cands, dna) }],
        check: (raw) => validateBuild(raw, items, cands),
        mock: () => ({ rows: items.map((i) => {
          const c = cands.get(i.id) ?? [];
          return { item_id: i.id, piece_id: c[0]?.id ?? null, alternates: c.slice(1, 3).map((p) => p.id), reason: "Closest colour on your Rack (mock)." };
        }) }),
        failMessage: "Couldn't match this reference to your Rack this time. Try again.",
      });
      rows = answer.value;
      model = answer.model;
      usageId = answer.usageId;
    }
    const { data, error } = await supabase.from("fit_builds").insert({
      extraction_id: id, style_dna_id: dna?.id ?? null, model, ai_usage_id: usageId,
      rows: rows.map((r) => ({ item_id: r.itemId, piece_id: r.pieceId, alternates: r.alternates, reason: r.reason })),
    }).select("id").single();
    if (error) throw new Refusal(`Couldn't save the build: ${error.message}`);
    refresh();
    return { buildId: data.id as number };
  });
}

/** The owner's edit of one row: another Rack piece, or leave it out. A new row; the newest wins. */
export async function chooseRow(input: { buildId: number; itemId: number; pieceId: number | null; excluded: boolean }): Promise<ActionResult> {
  return settle(async () => {
    await requireOwner();
    await tests();
    const buildId = Number(input.buildId);
    const itemId = Number(input.itemId);
    const excluded = !!input.excluded;
    const pieceId = excluded || input.pieceId === null ? null : Number(input.pieceId);
    if (![buildId, itemId].every((v) => Number.isSafeInteger(v) && v > 0) || (pieceId !== null && !(Number.isSafeInteger(pieceId) && pieceId > 0))) {
      throw new Refusal("Unknown row.");
    }
    if (!excluded && pieceId === null) throw new Refusal("Pick a piece, or leave the row out.");
    const supabase = await createClient();
    const { error } = await supabase.from("fit_build_choices").insert({ build_id: buildId, item_id: itemId, piece_id: pieceId, excluded });
    if (error) {
      if (/slot|Rack piece/.test(error.message)) throw new Refusal("That piece isn't on your Rack in this item's slot.");
      throw new Refusal(`Couldn't save your choice: ${error.message}`);
    }
    refresh();
  });
}
