import "server-only";

import { createClient } from "@/lib/supabase/server";

import { STYLE_MIN_PIECES, STYLE_MIN_REFS, type StyleDna } from "./style-types";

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
  const [refs, pieces, next] = await Promise.all([
    supabase.from("v_style_refs").select("inbox_item_id", { count: "exact", head: true }).eq("is_test", tests).not("extraction_id", "is", null),
    supabase.from("pieces").select("id", { count: "exact", head: true }).eq("is_test", tests).in("status", ["owned", "want"]),
    supabase.rpc("style_dna_today"),
  ]);
  if (refs.error || pieces.error) throw new Error(`style readiness: ${(refs.error ?? pieces.error)!.message}`);
  const capped = !tests && typeof next.data === "number" && next.data >= 4;
  return {
    refs: refs.count ?? 0, pieces: pieces.count ?? 0,
    ready: (refs.count ?? 0) >= STYLE_MIN_REFS && (pieces.count ?? 0) >= STYLE_MIN_PIECES,
    pendingUntil: capped ? "tomorrow" : null,
  };
}
