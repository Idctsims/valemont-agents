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
