import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { comboKalshiUrl, type KalshiLink, type Placement } from "./kalshi-link";
import type { ParlayDay, ParlayDayEntry, ParlayRecord } from "./parlays";

// The Parlays page's reads (db/091): one RPC each, through the owner's session
// (RLS). Test tickets (the _e2e_parlays agent) only for a verified e2e request.

export type ParlayDetails = {
  id: number; tier: string; scope: string; sport?: string; rv: string; cohort?: number; search?: string;
  slot: string; at: number; closes?: number; mode: string;
  stake: number; pays: number; outcome?: string; pnl?: number; paid?: number;
  scored: number; fee: number; maker?: number; fair: number; fair_se?: number; naive: number; rel: number;
  pairs?: number; measured?: number; prior?: number; edge_legs?: number;
  combo?: string; combo_reason?: string; fill?: string; eq?: string; rho?: string;
  legs: { m: string; side: "yes" | "no"; e?: string; label?: string }[];
  reasons: string[];
  close?: { status: string; clv?: number; clv_pct?: number; reason?: string; age_med?: number; age_max?: number; label?: string };
};

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today in Chicago, as the slots count days. */
export function chicagoToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now);
}

export async function loadParlayDay(supabase: SupabaseClient, day: string, withTests: boolean): Promise<ParlayDay> {
  const { data, error } = await supabase.rpc("parlay_day", { p_day: day, p_tests: withTests });
  if (error) throw new Error(`parlay_day: ${error.message}`);
  return data as ParlayDay;
}

export async function loadParlayRecord(supabase: SupabaseClient, withTests: boolean): Promise<ParlayRecord> {
  const { data, error } = await supabase.rpc("parlay_record", { p_tests: withTests });
  if (error) throw new Error(`parlay_record: ${error.message}`);
  return data as ParlayRecord;
}

export async function loadParlayDetails(supabase: SupabaseClient, id: number, withTests: boolean): Promise<ParlayDetails | null> {
  const { data, error } = await supabase.rpc("parlay_ticket", { p_id: id, p_tests: withTests });
  if (error) throw new Error(`parlay_ticket: ${error.message}`);
  return (data as ParlayDetails | null) ?? null;
}

/** Each finished ticket's return per $1, oldest first, by "tier:scope", for one cohort: the Record's lines
 *  (resolutions.pnl, CLAUDE.md §9; each agent on its own). Never throws: the cards go without a line. */
export async function loadRecordLines(supabase: SupabaseClient, cohort: string, withTests: boolean): Promise<Record<string, number[]>> {
  const PAGE = 1000;
  try {
    const { data: ag, error } = await supabase.from("agents").select("id, slug")
      .in("slug", ["parlay_safer", "parlay_mid", "parlay_lotto", ...(withTests ? ["_e2e_parlays"] : [])]);
    if (error) throw new Error(error.message);
    const ids = ((ag ?? []) as { id: number }[]).map((a) => a.id);
    const out: Record<string, number[]> = {};
    for (let from = 0; from < 10 * PAGE; from += PAGE) {
      const { data, error: e2 } = await supabase.from("resolutions")
        .select("p:pnl, c:commitments!inner(t:payload->>tier, s:payload->>scope)")
        .in("c.agent_id", ids).eq("c.mode", "paper").eq("c.payload->>rule_version", cohort).not("pnl", "is", null)
        .order("resolved_at").order("id").range(from, from + PAGE - 1);
      if (e2) throw new Error(e2.message);
      const rows = (data ?? []) as unknown as { p: number | string; c: { t: string; s: string | null } }[];
      for (const r of rows) (out[`${r.c.t}:${r.c.s ?? "sport"}`] ??= []).push(Number(r.p));
      if (rows.length < PAGE) break;
    }
    return out;
  } catch (e) {
    console.error(`record lines: ${(e as Error).message}`);
    return {};
  }
}

/** The e2e fixtures' day: the latest day the _e2e_parlays agent committed on (test requests only). */
export async function e2eParlayDay(supabase: SupabaseClient): Promise<string | null> {
  const { data: agent } = await supabase.from("agents").select("id").eq("slug", "_e2e_parlays").maybeSingle();
  const id = (agent as { id?: number } | null)?.id;
  if (!id) return null;
  const { data } = await supabase.from("commitments").select("committed_at").eq("agent_id", id)
    .order("committed_at", { ascending: false }).limit(1).maybeSingle();
  const at = (data as { committed_at?: string } | null)?.committed_at;
  return at ? chicagoToday(new Date(at)) : null;
}

// ---- Opening a ticket on Kalshi (db/104). The link rows and the placement
// marks are read directly (owner read policies); a write is one INSERT through
// RLS, and db/104's guards decide (a parlay ticket only, the rate limit; the
// worker settles a link). A guard's refusal comes back as its own words.

// The button opens the app's share form, built from the combo's two tickers (comboKalshiUrl);
// the stored `url` has no marketTicker, which shows one leg only.
type LinkRow = {
  id: number; status: KalshiLink["status"]; combo_event_ticker: string | null; combo_market_ticker: string | null;
  reason: string | null;
};
const LINK_COLS = "id, status, combo_event_ticker, combo_market_ticker, reason";

function asLink(r: LinkRow): KalshiLink {
  const url = r.status === "answered" && r.combo_event_ticker && r.combo_market_ticker
    ? comboKalshiUrl(r.combo_event_ticker, r.combo_market_ticker) : null;
  return { id: Number(r.id), status: r.status, ...(url ? { url } : {}), ...(r.reason ? { reason: r.reason } : {}) };
}

/** What a link is for: a parlay ticket (db/104), or ticket 0-2 of a Bet $X to win $Y answer (db/106, whose
 *  guard copies that ticket's legs from the answer: the client names the ticket, never its legs). */
export type LinkSource = { commitment_id: number } | { payout_request_id: number; payout_ticket: number };

/** The ticket's newest link row, or null (a number is a parlay ticket's commitment id). */
export async function loadLatestKalshiLink(supabase: SupabaseClient, source: number | LinkSource
): Promise<KalshiLink | null> {
  const s: LinkSource = typeof source === "number" ? { commitment_id: source } : source;
  let q = supabase.from("kalshi_combo_links").select(LINK_COLS);
  for (const [col, v] of Object.entries(s)) q = q.eq(col, v);
  const { data, error } = await q
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`kalshi_combo_links: ${error.message}`);
  return data ? asLink(data as LinkRow) : null;
}

export async function loadKalshiLink(supabase: SupabaseClient, id: number): Promise<KalshiLink | null> {
  const { data, error } = await supabase.from("kalshi_combo_links").select(LINK_COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(`kalshi_combo_links: ${error.message}`);
  return data ? asLink(data as LinkRow) : null;
}

/** A queued or answered link is reused; otherwise a new queued row. A tap that loses a race
 *  (db/104's one-open index) reads the winner back. */
export async function requestKalshiLinkRow(supabase: SupabaseClient, source: number | LinkSource
): Promise<{ link: KalshiLink } | { refused: string }> {
  const s: LinkSource = typeof source === "number" ? { commitment_id: source } : source;
  const latest = await loadLatestKalshiLink(supabase, s);
  if (latest && (latest.status === "queued" || latest.status === "answered")) return { link: latest };
  const row: Record<string, number> = { ...s };
  const { data, error } = await supabase.from("kalshi_combo_links").insert(row).select(LINK_COLS).single();
  if (error) {
    if (error.code === "23505") {
      const again = await loadLatestKalshiLink(supabase, s);
      if (again) return { link: again };
    }
    const m = /kalshi_combo_links: (.*)/.exec(error.message);
    if (m) return { refused: m[1] };
    throw new Error(`kalshi_combo_links: ${error.message}`);
  }
  return { link: asLink(data as LinkRow) };
}

type PlacementRow = { commitment_id: number; placed: boolean; stake: string | number | null;
                      payout: string | number | null; after_start: boolean };

const num = (v: string | number | null) => (v === null ? null : Number(v));

/** The ticket's latest mark, if it is placed (an undo, or no mark, is null). */
export async function loadPlacement(supabase: SupabaseClient, commitmentId: number): Promise<Placement | null> {
  const { data, error } = await supabase.from("parlay_placements")
    .select("commitment_id, placed, stake, payout, after_start").eq("commitment_id", commitmentId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`parlay_placements: ${error.message}`);
  const r = data as PlacementRow | null;
  return r?.placed ? { stake: num(r.stake), payout: num(r.payout), afterStart: r.after_start } : null;
}

/** A mark (placed, with optional amounts) or an undo (placed false). */
export async function createPlacement(supabase: SupabaseClient, commitmentId: number, placed: boolean,
                                      stake: number | null, payout: number | null): Promise<{ refused: string } | null> {
  const { error } = await supabase.from("parlay_placements")
    .insert({ commitment_id: commitmentId, placed, stake: placed ? stake : null, payout: placed ? payout : null });
  if (!error) return null;
  const m = /parlay_placements: (.*)/.exec(error.message);
  if (m) return { refused: m[1] };
  if (error.code === "23514") return { refused: "Payout if it hits has to be more than the stake." };
  throw new Error(`parlay_placements: ${error.message}`);
}

/** The day's tickets whose latest mark is placed (one read; never throws: the cards just go without the tag). */
export async function loadPlacedIds(supabase: SupabaseClient, ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const [{ data, error }, bets] = await Promise.all([
    supabase.from("parlay_placements").select("commitment_id, placed")
      .in("commitment_id", ids).order("created_at", { ascending: false }).order("id", { ascending: false }),
    supabase.rpc("my_bets_placed", { p_ids: ids }),
  ]);
  // A real bet found on Kalshi (db/110) is placed, whatever the marks say.
  if (bets.error) console.error(`my_bets_placed: ${bets.error.message}`);
  const placed = new Set<number>(((bets.data as (number | string)[] | null) ?? []).map(Number));
  if (error) {
    console.error(`parlay_placements: ${error.message}`);
    return [...placed];
  }
  const seen = new Set<number>();
  for (const r of (data ?? []) as { commitment_id: number; placed: boolean }[]) {
    const id = Number(r.commitment_id);
    if (seen.has(id)) continue;
    seen.add(id);
    if (r.placed) placed.add(id);
  }
  return [...placed];
}

/** The day menu (db/092). Never throws: the page keeps its arrows if the menu can't load. */
export async function loadParlayDays(supabase: SupabaseClient, withTests: boolean): Promise<ParlayDayEntry[] | null> {
  const { data, error } = await supabase.rpc("parlay_days", { p_tests: withTests });
  if (error) {
    console.error(`parlay_days: ${error.message}`);
    return null;
  }
  return (data as ParlayDayEntry[] | null) ?? [];
}
