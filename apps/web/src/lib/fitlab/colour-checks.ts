import "server-only";

import { createClient } from "@/lib/supabase/server";

import type { ColourResult } from "./colour";
import { piecesByIds } from "./rack";

// Colour checks' reads (Fit Lab 6.5, db/100), through the owner's session (RLS).

export type StoredCheck = { check: ColourResult; at: string; names: Record<number, string> };

/** Names for the pieces a check mentions (on the fit, or a Rack fix). */
export async function pieceNames(ids: number[], tests: boolean): Promise<Record<number, string>> {
  const cards = await piecesByIds([...new Set(ids)], tests);
  return Object.fromEntries(cards.map((c) => [c.id, `${c.title ?? c.category}${c.color ? `, ${c.color}` : ""}`]));
}

export function mentioned(c: ColourResult): number[] {
  return [...c.pieces.map((p) => p.pieceId), ...c.fixes.flatMap((f) => [f.swapPieceId, ...(f.rackPieceId ? [f.rackPieceId] : [])])];
}

/** The latest check of one saved version, or null. */
export async function latestColourCheck(fitId: number, version: number, tests: boolean): Promise<StoredCheck | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("colour_checks").select("result, created_at")
    .eq("fit_id", fitId).eq("fit_version", version).eq("is_test", tests).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`colour check: ${error.message}`);
  if (!data) return null;
  const check = data.result as ColourResult;
  return { check, at: data.created_at, names: await pieceNames(mentioned(check), tests) };
}

/** The gallery's verdict chips (the redesign): each fit's latest check on its latest version, if any. */
export async function latestVerdicts(fits: { id: number; version: number }[], tests: boolean): Promise<Map<number, ColourResult["verdict"]>> {
  const out = new Map<number, ColourResult["verdict"]>();
  if (fits.length === 0) return out;
  const supabase = await createClient();
  const { data, error } = await supabase.from("colour_checks").select("fit_id, fit_version, result, id")
    .in("fit_id", fits.map((f) => f.id)).eq("is_test", tests).order("id", { ascending: false }).limit(500);
  if (error) throw new Error(`colour verdicts: ${error.message}`);
  const want = new Map(fits.map((f) => [f.id, f.version]));
  for (const r of data ?? []) {
    if (!out.has(r.fit_id) && want.get(r.fit_id) === r.fit_version) out.set(r.fit_id, (r.result as ColourResult).verdict);
  }
  return out;
}
