import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { clockWords, gameDay } from "@/lib/gameday/slate";
import { slateSides, type TeamRow } from "@/lib/gameday/teams";
import type { BoardCard, Credits, LiveScore, SportChip } from "./board";
import type { ComboState, Quote } from "./combo";
import type { GameMeta, GameTabs, Tab, TabEvent } from "./game";
import type { PayoutAnswer, PayoutState } from "./payout";
import { pageSize, type SinglesPage, type SinglesQuery } from "./singles";
import { inTickerOrder, teamTuples } from "./teams";

// Reads only, through the owner's session (RLS on db/071's tables), via its
// narrow functions: never the tables themselves. One sport's cards (the
// board), one game's tabs (its page).

export async function loadSports(supabase: SupabaseClient, withTests: boolean): Promise<SportChip[]> {
  const { data, error } = await supabase.rpc("kalshi_board_sports", { p_tests: withTests });
  if (error) throw new Error(`Couldn't read the board: ${error.message}`);
  return (data ?? []) as SportChip[];
}

/** The board's cards (db/083): each game's teams, moneyline prices and consensus, main spread and total,
 *  and whether it holds a claimed edge. One sport, every game; the Claimed edges filter is applied here. */
export async function loadCards(supabase: SupabaseClient, sport: string, withTests: boolean): Promise<BoardCard[]> {
  const { data, error } = await supabase.rpc("kalshi_board_cards", { p_sport: sport, p_tests: withTests });
  if (error) throw new Error(`Couldn't read the games: ${error.message}`);
  return ((data ?? []) as BoardCard[]).map((c) => (c.w ? { ...c, w: inTickerOrder(c.g, c.w, (w) => w[0]) } : c));
}

type LiveRow = { id: number; status: string | null; status_detail: string | null; score: { home?: unknown; away?: unknown } | null };

/** A linked ESPN game once it has started; swapped when Kalshi names the home side first. */
function liveScore(r: LiveRow, swapped: boolean): LiveScore | undefined {
  if (!r.status || r.status === "scheduled") return undefined;
  const st = r.status === "final" ? "final" : r.status === "postponed" || r.status === "canceled" ? "off" : "live";
  const words = st === "final" ? "Final" : r.status === "postponed" ? "Postponed" : r.status === "canceled" ? "Called off"
    : clockWords({ detail: r.status_detail ?? undefined, status: r.status as "live" });
  const [a, h] = [Number(r.score?.away ?? NaN), Number(r.score?.home ?? NaN)];
  return { st, words, ...(Number.isFinite(a) && Number.isFinite(h) ? { score: swapped ? [h, a] : [a, h] } : {}) };
}

/** The scores of a sport's games that have started, by game ticker. Never throws: the board goes without them. */
export async function loadBoardLive(supabase: SupabaseClient, cards: readonly BoardCard[], now: number): Promise<Record<string, LiveScore>> {
  const begun = cards.filter((c) => c.at <= now && c.tm).map((c) => c.g).slice(0, 150);
  const swapped = new Set(cards.filter((c) => c.hs).map((c) => c.g));
  if (!begun.length) return {};
  try {
    const { data, error } = await supabase.from("kalshi_board_events")
      .select("g:event_ticker, id:sports_event_id").in("event_ticker", begun).not("sports_event_id", "is", null);
    if (error) throw new Error(error.message);
    const links = (data ?? []) as { g: string; id: number }[];
    if (!links.length) return {};
    const { data: ev, error: e2 } = await supabase.from("sports_events")
      .select("id, status, status_detail, score").in("id", links.map((l) => l.id));
    if (e2) throw new Error(e2.message);
    const by = new Map(((ev ?? []) as LiveRow[]).map((r) => [r.id, r]));
    const out: Record<string, LiveScore> = {};
    for (const l of links) {
      const r = by.get(l.id);
      const s = r && liveScore(r, swapped.has(l.g));
      if (s) out[l.g] = s;
    }
    return out;
  } catch (e) {
    console.error(`board scores: ${(e as Error).message}`);
    return {};
  }
}

// ---- The game page (db/079): the three tabs' counts, and one tab (one stat
// of the Players tab) at a time. The header reads the game's own event row
// (select-only for the owner, db/071), the one read here not through a function.

/** The game's header: its title, start, sport and league, from its own event (else any of its events). */
export async function loadGameMeta(supabase: SupabaseClient, game: string, withTests: boolean): Promise<GameMeta | null> {
  let q = supabase.from("kalshi_board_events")
    .select("event_ticker, series_ticker, game_title, starts_at, milestone_start, is_test, sports_event_id")
    .eq("game_ticker", game)
    .limit(50);
  if (!withTests) q = q.eq("is_test", false);
  const { data, error } = await q;
  if (error) throw new Error(`Couldn't read the game: ${error.message}`);
  const rows = (data ?? []) as { event_ticker: string; series_ticker: string; game_title: string | null;
                                 starts_at: string | null; milestone_start: string | null; is_test: boolean;
                                 sports_event_id: number | null }[];
  if (rows.length === 0) return null;
  const ev = rows.find((r) => r.event_ticker === game) ?? rows[0];
  const { data: s, error: e2 } = await supabase.from("kalshi_series_board")
    .select("sport, league").eq("series_ticker", ev.series_ticker).maybeSingle();
  if (e2) throw new Error(`Couldn't read the game's series: ${e2.message}`);
  const series = (s ?? null) as { sport: string | null; league: string | null } | null;
  // The linked ESPN game's teams (names, logos, colours: the mock's header), when the game's own event has one.
  const own = rows.find((r) => r.event_ticker === game);
  let teams: ReturnType<typeof teamTuples> = null;
  let extra: Partial<GameMeta> = {};
  if (own?.sports_event_id) {
    const { data: se, error: e3 } = await supabase.from("sports_events")
      .select("id, espn_id, starts_at, status, status_detail, score, participants, home, away, home_away_swapped, kind").eq("id", own.sports_event_id).maybeSingle();
    if (e3) throw new Error(`Couldn't read the game's teams: ${e3.message}`);
    const row = se as LiveRow & { participants: unknown; home: string | null; away: string | null; home_away_swapped: boolean | null;
                                  kind: string; espn_id: string; starts_at: string } | null;
    if (row && row.kind === "game") {
      teams = teamTuples(row);
      const side = (s: "away" | "home", k: string) => {
        const v = (row.participants as Record<string, Record<string, unknown>> | null)?.[s]?.[k];
        return typeof v === "string" ? v : null;
      };
      const t: TeamRow = { id: row.id, aloc: side("away", "loc"), an: side("away", "nick"), al: side("away", "logo"), ac: side("away", "color"),
                           hloc: side("home", "loc"), hn: side("home", "nick"), hl: side("home", "logo"), hc: side("home", "color"),
                           aa: side("away", "alt"), ha: side("home", "alt") };
      const sides = slateSides(t);
      const live = liveScore(row, !!row.home_away_swapped);
      extra = { se: row.id, eid: row.espn_id, day: gameDay(row.starts_at),
                ...(sides ? { sides: row.home_away_swapped ? [sides[1], sides[0]] : sides } : {}), ...(live ? { live } : {}) };
    }
  }
  return { g: game, title: ev.game_title ?? game, startsAt: ev.starts_at ?? ev.milestone_start,
           sport: series?.sport ?? null, league: series?.league ?? null, test: ev.is_test,
           ...(teams ? { tm: teams.tm, ...(teams.hs ? { hs: true } : {}) } : {}), ...extra };
}

export async function loadGameTabs(supabase: SupabaseClient, game: string, withTests: boolean): Promise<GameTabs> {
  const { data, error } = await supabase.rpc("kalshi_board_game_tabs", { p_game: game, p_tests: withTests });
  if (error) throw new Error(`Couldn't read the game's tabs: ${error.message}`);
  const d = (data ?? {}) as Partial<GameTabs>;
  return { lines: Number(d.lines ?? 0), players: Number(d.players ?? 0), periods: Number(d.periods ?? 0),
           other: Number(d.other ?? 0), stats: Array.isArray(d.stats) ? d.stats : [], asof: d.asof ?? null };
}

/** One tab's events; on the Players tab one stat (OTHER_STAT, "", for markets with none). */
export async function loadGameTab(
  supabase: SupabaseClient, game: string, tab: Tab, stat: string | null, withTests: boolean,
): Promise<TabEvent[]> {
  const { data, error } = await supabase.rpc("kalshi_board_game_tab", {
    p_game: game, p_tab: tab, p_tests: withTests, p_stat: tab === "players" ? stat : null,
  });
  if (error) throw new Error(`Couldn't read that tab: ${error.message}`);
  return (data ?? []) as TabEvent[];
}

/** The Odds API's month (db/073 odds_api_usage): spent / 500 on /betting. */
export async function loadCredits(supabase: SupabaseClient): Promise<Credits> {
  const { data, error } = await supabase.rpc("odds_api_usage");
  if (error) throw new Error(`Couldn't read the Odds API credits: ${error.message}`);
  const d = (data ?? {}) as Partial<Credits>;
  return { used: d.used === null || d.used === undefined ? null : Number(d.used),
           spent: Number(d.spent ?? 0), allowance: Number(d.allowance ?? 500),
           remaining: d.remaining === null || d.remaining === undefined ? null : Number(d.remaining),
           calls: Number(d.calls ?? 0) };
}

// ---- Combo pricing (db/076): the owner inserts a request (its trigger queues
// the worker's price_combo job) and reads it back with its quote.

/** The new request's id. A refusal (db/077's rate limit, a malformed leg) is the guard's message. */
export async function createComboRequest(
  supabase: SupabaseClient, legs: { market_ticker: string; side: "yes" | "no" }[],
): Promise<{ id: number } | { refused: string }> {
  const { data, error } = await supabase.from("combo_requests").insert({ legs }).select("id").single();
  if (error) {
    if (/combo_requests:/.test(error.message)) return { refused: error.message };
    throw new Error(`Couldn't ask for a price: ${error.message}`);
  }
  return { id: Number((data as { id: number }).id) };
}

export async function loadComboRequest(supabase: SupabaseClient, id: number): Promise<ComboState | null> {
  const { data, error } = await supabase
    .from("combo_requests")
    .select("status, reason, created_at, answered_at, combo_quotes(naive_p, fair_p, se, blocks, kalshi_naive_cost, "
      + "combo_status, combo_reason, prior_pairs, unmodeled_pairs, rho_version, compute_ms)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read the price: ${error.message}`);
  if (!data) return null;
  const r = data as unknown as {
    status: ComboState["status"]; reason: string | null; created_at: string; answered_at: string | null;
    combo_quotes: Quote | Quote[] | null;
  };
  const q = Array.isArray(r.combo_quotes) ? r.combo_quotes[0] : r.combo_quotes;
  if (r.status === "answered" && q) {
    return { status: "answered", createdAt: r.created_at, answeredAt: r.answered_at ?? r.created_at,
             quote: { ...q, naive_p: Number(q.naive_p), fair_p: Number(q.fair_p),
                      se: q.se === null ? null : Number(q.se),
                      kalshi_naive_cost: q.kalshi_naive_cost === null ? null : Number(q.kalshi_naive_cost) } };
  }
  if (r.status === "refused" || r.status === "failed") {
    return { status: r.status, reason: r.reason ?? "", createdAt: r.created_at };
  }
  return { status: "queued", createdAt: r.created_at };
}

/** The Props tab's page (db/093): one sport, one tier, Props or Lines, 50 sides at a time. */
export async function loadSingles(supabase: SupabaseClient, sport: string, q: SinglesQuery, withTests: boolean): Promise<SinglesPage> {
  const { data, error } = await supabase.rpc("kalshi_singles", {
    p_sport: sport, p_kind: q.kind, p_tier: q.tier, p_q: q.q ?? null, p_sort: q.sort,
    p_offset: q.offset, p_limit: pageSize(q.kind), p_tests: withTests,
  });
  if (error) throw new Error(`Couldn't read the props: ${error.message}`);
  return (data ?? { asof: 0, counts: {}, rows: [] }) as SinglesPage;
}

/** "Bet $X to win $Y" (db/094): a request the worker answers. The id, or the guard's refusal (the rate limit). */
export async function createPayoutRequest(supabase: SupabaseClient, stake: number, payout: number,
                                          isTest: boolean): Promise<{ id: number } | { refused: string }> {
  const { data, error } = await supabase.from("payout_requests").insert({ stake, payout, is_test: isTest })
    .select("id").single();
  if (error) {
    if (/payout_requests:/.test(error.message)) return { refused: error.message };
    throw new Error(`Couldn't ask: ${error.message}`);
  }
  return { id: Number((data as { id: number }).id) };
}

export async function loadPayoutRequest(supabase: SupabaseClient, id: number): Promise<PayoutState | null> {
  const { data, error } = await supabase
    .from("payout_requests")
    .select("status, reason, created_at, answered_at, payout_answers(tickets, nearest, target_price, candidates, compute_ms)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read the answer: ${error.message}`);
  if (!data) return null;
  const r = data as unknown as {
    status: PayoutState["status"]; reason: string | null; created_at: string; answered_at: string | null;
    payout_answers: PayoutAnswer | PayoutAnswer[] | null;
  };
  const a = Array.isArray(r.payout_answers) ? r.payout_answers[0] : r.payout_answers;
  if (r.status === "answered" && a) {
    return { status: "answered", createdAt: r.created_at, answeredAt: r.answered_at ?? r.created_at,
             answer: { ...a, target_price: Number(a.target_price) } };
  }
  if (r.status === "failed") return { status: "failed", reason: r.reason ?? "", createdAt: r.created_at };
  return { status: "queued", createdAt: r.created_at };
}
