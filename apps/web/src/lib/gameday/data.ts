import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { SEARCH_BACK_DAYS, SEARCH_ROWS, searchFilter, searchPattern, teamHits, type SearchRow, type TeamHit } from "./search";
import type { LivePatch, SlateRow, Status } from "./slate";
import { slateSides, type TeamRow } from "./teams";
import type { TvTier } from "./tiers";

// Reads only, through the owner's session (RLS on sports_events, db/065),
// via db/068's narrow functions, never Realtime. One exception: the slate's
// team faces (logo, colour, city, nickname), read from sports_events by id,
// eight JSON paths and nothing else (owner, Nov 20: the cards with logos).
//   gameday_slate   the page: ~29 KB for the five on a weekday (measured
//                   Nov 5 on production's rows), ~50 KB with All sports
//   gameday_live    the 60 s poll: ~35 bytes per polled game
//   gameday_event   the detail page: one object, ~1 KB

export async function loadSlate(
  supabase: SupabaseClient,
  opts: { day: string; all: boolean; withTests: boolean },
): Promise<SlateRow[]> {
  const { data, error } = await supabase.rpc("gameday_slate", { p_day: opts.day, p_all: opts.all, p_tests: opts.withTests });
  if (error) throw new Error(`Couldn't read Game Day: ${error.message}`);
  const rows = (data ?? []) as SlateRow[];
  return withTeams(supabase, rows);
}

const SIDES = [
  "id",
  "aloc:participants->away->>loc", "an:participants->away->>nick",
  "al:participants->away->>logo", "ac:participants->away->>color",
  "hloc:participants->home->>loc", "hn:participants->home->>nick",
  "hl:participants->home->>logo", "hc:participants->home->>color",
].join(",");

/** The posters' extras: the second colours and ESPN's id (it finds the star players). */
const POSTER = `${SIDES},aa:participants->away->>alt,ha:participants->home->>alt,eid:espn_id`;

/** The games' logos and colours. Cosmetic: a failed read leaves the cards without them, logged, never a broken page. */
async function withTeams(supabase: SupabaseClient, rows: SlateRow[]): Promise<SlateRow[]> {
  const ids = rows.filter((r) => r.home && r.away).map((r) => r.id);
  if (ids.length === 0) return rows;
  const { data, error } = await supabase.from("sports_events").select(POSTER).in("id", ids);
  if (error) {
    console.error(`gameday: team faces unread: ${error.message}`);
    return rows;
  }
  const byId = new Map<number, NonNullable<SlateRow["tm"]>>();
  const eids = new Map<number, string>();
  for (const t of (data ?? []) as unknown as TeamRow[]) {
    const sides = slateSides(t);
    if (sides) byId.set(t.id, sides);
    if (t.eid) eids.set(t.id, t.eid);
  }
  return rows.map((r) => {
    const tm = byId.get(r.id);
    const eid = eids.get(r.id);
    return { ...r, ...(tm ? { tm } : {}), ...(eid ? { eid } : {}) };
  });
}

export async function loadLive(supabase: SupabaseClient, ids: number[]): Promise<LivePatch[]> {
  const { data, error } = await supabase.rpc("gameday_live", { p_ids: ids });
  if (error) throw new Error(`Couldn't read the live scores: ${error.message}`);
  return (data ?? []) as LivePatch[];
}

export type KalshiState = "linked" | "not_listed" | "not_linked" | "out_of_scope" | null;

export type GameEvent = {
  id: number;
  league: string;
  league_label: string;
  kind: string;
  day: string;
  starts_at: string;
  time_tbd: boolean;
  title: string;
  event_name: string;
  session: string | null;
  home: string | null;
  away: string | null;
  participants:
    | { home?: { name?: string; rank?: number; abbr?: string }; away?: { name?: string; rank?: number; abbr?: string } }
    | { name?: string; winner?: boolean; sets?: (number | string)[] }[]
    | null;
  broadcast: string[];
  tv_tier: TvTier;
  venue: string | null;
  neutral_site: boolean | null;
  status: Status;
  status_detail: string | null;
  period: number | null;
  clock: string | null;
  score: Record<string, unknown> | null;
  is_test: boolean;
  kalshi: { state: KalshiState; reason: string | null; ticker: string | null; series: string | null };
  sessions: { id: number; session: string; starts_at: string; time_tbd: boolean; status: Status }[] | null;
  standings: { session: string; status: Status; score: Record<string, unknown> } | null;
};

export async function loadEvent(supabase: SupabaseClient, id: number): Promise<GameEvent | null> {
  const { data, error } = await supabase.rpc("gameday_event", { p_id: id });
  if (error) throw new Error(`Couldn't read that game: ${error.message}`);
  return (data ?? null) as GameEvent | null;
}

/**
 * The team search (owner, Nov 21): games from SEARCH_BACK_DAYS ago on whose
 * home or away name holds the text (searchFilter), narrow columns, at
 * most SEARCH_ROWS rows (~110 KB at worst, a two-letter search), then one
 * hit per team (search.ts). Test rows only for a marked
 * e2e request.
 */
export async function searchTeams(supabase: SupabaseClient, q: string, withTests: boolean): Promise<TeamHit[]> {
  const pat = searchPattern(q);
  if (!pat) return [];
  const since = new Date(Date.now() - SEARCH_BACK_DAYS * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("sports_events")
    .select(`${SIDES},league,home,away,starts_at,status`)
    .eq("kind", "game")
    .eq("is_test", withTests)
    .gte("starts_at", since)
    .or(searchFilter(pat))
    .order("starts_at")
    .limit(SEARCH_ROWS);
  if (error) throw new Error(`Couldn't search the teams: ${error.message}`);
  return teamHits((data ?? []) as unknown as SearchRow[], q, Date.now());
}
