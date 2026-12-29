import "server-only";

import { createClient } from "@/lib/supabase/server";

import { wornRefCount } from "./build";
import type { PieceImage } from "./rack";
import { STYLE_MIN_PIECES, STYLE_MIN_REFS, type StyleDna } from "./style-types";
import { finishedWith, roomierBox, uniformLines, uniformPicks, type Part, type WornItem } from "./uniform";

// Style DNA's reads (Fit Lab 6.5, db/100), through the owner's session (RLS).

export type StyleReadiness = { refs: number; pieces: number; ready: boolean; pendingUntil: string | null };

export async function currentStyleDna(tests: boolean): Promise<StyleDna | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("style_dna")
    .select("id, version, created_at, summary, palette, silhouettes, staples, sources")
    .eq("is_test", tests).order("version", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`style dna: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id, version: data.version, at: data.created_at, summary: data.summary,
    palette: (data.palette ?? []) as StyleDna["palette"], silhouettes: data.silhouettes ?? [], staples: data.staples ?? [],
    sources: { refs: 0, pieces: 0, fits: 0, inspo: 0, ...(data.sources as Partial<StyleDna["sources"]> | null) },
  };
}

/** How close Style DNA is to being shown, and whether today's cap has pushed the next rebuild to tomorrow. */
export async function styleReadiness(tests: boolean): Promise<StyleReadiness> {
  const supabase = await createClient();
  const [refRows, pieces, next] = await Promise.all([
    supabase.from("v_style_refs").select("extraction_id").eq("is_test", tests).not("extraction_id", "is", null).limit(500),
    supabase.from("pieces").select("id", { count: "exact", head: true }).eq("is_test", tests).in("status", ["owned", "want"]),
    supabase.rpc("style_dna_today"),
  ]);
  if (refRows.error || pieces.error) throw new Error(`style readiness: ${(refRows.error ?? pieces.error)!.message}`);
  // Count as the worker does: a reference counts only with a worn item in it.
  const ids = (refRows.data ?? []).map((r) => r.extraction_id as number);
  let refs = 0;
  if (ids.length) {
    const { data: items, error } = await supabase.from("extraction_items").select("extraction_id, kind").in("extraction_id", ids);
    if (error) throw new Error(`style readiness: ${error.message}`);
    refs = wornRefCount(ids, items ?? []);
  }
  const capped = !tests && typeof next.data === "number" && next.data >= 4;
  return {
    refs, pieces: pieces.count ?? 0,
    ready: refs >= STYLE_MIN_REFS && (pieces.count ?? 0) >= STYLE_MIN_PIECES,
    pendingUntil: capped ? "tomorrow" : null,
  };
}

export type Uniform = { photos: Partial<Record<Part, PieceImage>>; finish: string | null };

/** The photos for your uniform: each part's crop from a look marked as a style reference (signed for 10
 *  minutes), and what those looks are finished with. A photo that can't be signed is left out. */
export async function uniformPhotos(dna: StyleDna, tests: boolean): Promise<Uniform> {
  const supabase = await createClient();
  const { data: refs } = await supabase.from("v_style_refs").select("extraction_id").eq("is_test", tests).not("extraction_id", "is", null).limit(60);
  const ids = (refs ?? []).map((r) => r.extraction_id as number);
  if (ids.length === 0) return { photos: {}, finish: null };
  const [{ data: rows }, { data: looks }] = await Promise.all([
    supabase.from("extraction_items").select("id, extraction_id, category, slot, attributes, x0, y0, x1, y1").in("extraction_id", ids).not("slot", "is", null),
    supabase.from("extractions").select("id, storage_path, width, height").in("id", ids).not("storage_path", "is", null),
  ]);
  const shots = new Map((looks ?? []).map((l) => [l.id as number, l]));
  const items: WornItem[] = (rows ?? []).map((r) => ({
    id: r.id, look: r.extraction_id, category: r.category, slot: r.slot, color: (r.attributes as { color?: string } | null)?.color ?? null, box: [r.x0, r.y0, r.x1, r.y1],
  }));
  const picks = Object.entries(uniformPicks(uniformLines(dna.staples), items.filter((i) => shots.has(i.look)))) as [Part, WornItem][];
  const paths = [...new Set(picks.map(([, i]) => shots.get(i.look)!.storage_path as string))];
  const { data: signed, error } = paths.length ? await supabase.storage.from("fitlab").createSignedUrls(paths, 10 * 60) : { data: [], error: null };
  if (error) console.error("uniform: couldn't sign", paths.length, "photos:", error.message);
  const url = new Map((signed ?? []).filter((x) => x.path && x.signedUrl).map((x) => [x.path!, x.signedUrl]));
  const photos: Uniform["photos"] = {};
  for (const [part, i] of picks) {
    const shot = shots.get(i.look)!;
    const at = url.get(shot.storage_path);
    if (at) photos[part] = { url: at, crop: roomierBox(i.box, shot.width, shot.height), width: shot.width, height: shot.height };
  }
  return { photos, finish: finishedWith(items) };
}
