import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { addDays } from "@/lib/goals/period";

import { chicagoToday, loadParlayDay } from "./parlay-data";
import { loadParlayLive } from "./parlay-live";
import { pickTicket, requests, type GameLive, type ParlayGame, type ParlayTicket } from "./parlays";

export type HomeTicket = { t: ParlayTicket; games: Record<string, ParlayGame>; live: Record<string, GameLive>; open: number };

/** The practice ticket Home shows, with its players' photos; yesterday's until today's land. */
export async function homeTicket(supabase: SupabaseClient, now: number, withTests: boolean): Promise<HomeTicket | null> {
  const today = chicagoToday();
  for (const d of [today, addDays(today, -1)]) {
    const day = await loadParlayDay(supabase, d, withTests);
    const t = pickTicket(day.tickets, now);
    if (!t) continue;
    // Photos and counts are ESPN's: without them the faces are initials.
    const live = await loadParlayLive(supabase, requests([t], day.games)).catch(() => ({}));
    return { t, games: day.games, live, open: day.tickets.filter((x) => !x.outcome && !x.lost).length };
  }
  return null;
}
