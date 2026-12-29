import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { trackedPoints, type WorthPoint } from "@/lib/betting/bet-worth-points";
import { asAlertStep, parseNight, type AlertStep, type Night, type Play } from "@/lib/betting/live-bets";
import { betPlays, diedAt, nightFrom, secs, type GraphPlay, type Lines, type Tonight } from "@/lib/betting/live-graph";
import { parseBetDetail, parseMyBets, type BetDetail, type MyBetsHome, type Show } from "@/lib/betting/my-bets";

/** The My Bets page (db/111). Real bets, or with a verified test marker the
 *  fixtures instead: never both. Throws: a money page never shows a guess. */
export async function loadMyBets(supabase: SupabaseClient, withTests: boolean, show: Show, limit: number): Promise<MyBetsHome> {
  const { data, error } = await supabase.rpc("my_bets_home", { p_tests: withTests, p_show: show, p_limit: limit });
  if (error) throw new Error(`my_bets_home: ${error.message}`);
  return parseMyBets(data);
}

/** What the open bets are worth right now (db/112). null when it can't be read: the bets still show. */
export async function loadNight(supabase: SupabaseClient, withTests: boolean): Promise<Night | null> {
  try {
    const { data, error } = await supabase.rpc("my_bets_live", { p_tests: withTests });
    if (error) throw new Error(error.message);
    return parseNight(data);
  } catch (e) {
    console.error(`my_bets_live: ${(e as Error).message}`);
    return null;
  }
}

/** The cash-out alerts' setting (db/113). null when it can't be read: the bets still show. */
export async function loadAlertStep(supabase: SupabaseClient, withTests: boolean): Promise<AlertStep | null> {
  const { data, error } = await supabase.from("my_bet_alert_settings").select("first_step").eq("is_test", withTests).maybeSingle();
  if (error) console.error(`my_bet_alert_settings: ${error.message}`);
  return asAlertStep(data?.first_step);
}

type Moment = { id: number; at: string; leg: string; side: "yes" | "no"; kind: Play["k"]; was: number; chance: number; moved: number };
const MOMENT = "id, at, leg, side, kind, was, chance, moved";
const asPlay = (m: Moment, title?: string): Play =>
  ({ id: m.id, at: secs(m.at)!, m: m.leg, s: m.side, k: m.kind, was: Number(m.was), p: Number(m.chance), d: Number(m.moved), ...(title ? { t: title } : {}) });

/** The worth the worker has written down for a bet, a point each time it moved, and the plays that moved
 *  it. null: too little to draw. */
export async function loadTracked(supabase: SupabaseClient, d: BetDetail, withTests: boolean, now: number):
    Promise<{ points: WorthPoint[]; plays: GraphPlay[] } | null> {
  const bet = d.bet, tickers = [...new Set(d.legs.map((l) => l.m))];
  const [line, moments] = await Promise.all([
    supabase.rpc("my_bet_worth", { p_ticker: bet.k, p_tests: withTests }),
    tickers.length && bet.o
      ? supabase.from("my_bet_moments").select(MOMENT).in("leg", tickers).eq("is_test", withTests).gte("at", bet.o)
        .lte("at", bet.c ?? new Date(now * 1000).toISOString()).order("at").limit(500)
      : { data: [], error: null },
  ]);
  if (line.error) {
    console.error(`my_bet_worth: ${line.error.message}`);
    return null;
  }
  if (moments.error) console.error(`my_bet_moments: ${moments.error.message}`);
  const plays = ((moments.data ?? []) as Moment[]).filter((m) => d.legs.some((l) => l.m === m.leg && l.side === m.side)).map((m) => asPlay(m));
  // A lost bet's last worth was above nothing: the worker stops pricing it the minute it dies.
  const closed = secs(bet.c), raw = Array.isArray(line.data) ? line.data : [];
  if (bet.st === "lost" && closed !== undefined && raw.length) raw.push([diedAt(d.legs, bet.miss ?? 0, plays, closed), 0]);
  const points = trackedPoints(bet, raw, now);
  return points && { points, plays: betPlays(raw, plays) };
}

const PAGE = 1000, PAGES = 6;
/** Bets that lost tonight whose legs are read, for their faces and the moment they died. */
const LOST_READ = 20;

/** The night behind the live graph: what every bet has been worth since six, the plays, and the bets that
 *  already lost. null when it can't be read: the page shows without its graph. */
export async function loadTonight(supabase: SupabaseClient, withTests: boolean): Promise<{ tonight: Tonight; lost: BetDetail[] } | null> {
  const from = nightFrom(Math.floor(Date.now() / 1000)), since = new Date(from * 1000).toISOString();
  const must = <T,>(what: string, r: { data: T | null; error: { message: string } | null }): T => {
    if (r.error || r.data === null) throw new Error(`${what}: ${r.error?.message ?? "no answer"}`);
    return r.data;
  };
  const readLines = async (): Promise<Lines> => {
    const lines: Lines = {};
    // Newest first, so a very busy night loses its start and never its end.
    for (let i = 0; i < PAGES; i++) {
      const rows = must("my_bet_line", await supabase.from("my_bet_line").select("ticker, at, worth").eq("is_test", withTests)
        .gte("at", since).order("at", { ascending: false }).order("id", { ascending: false }).range(i * PAGE, (i + 1) * PAGE - 1));
      for (const r of rows) (lines[r.ticker] ??= []).push([secs(r.at)!, Number(r.worth)]);
      if (rows.length < PAGE) break;
    }
    for (const own of Object.values(lines)) own.reverse();
    return lines;
  };
  try {
    const [lines, moments, over] = await Promise.all([
      readLines(),
      supabase.from("my_bet_moments").select(MOMENT).eq("is_test", withTests).gte("at", since).order("at", { ascending: false }).limit(500),
      supabase.from("my_bets").select("ticker, status, staked, opened_at, closed_at").eq("is_test", withTests).gte("closed_at", since)
        .order("staked", { ascending: false }).limit(200),
    ]);
    const plain = (must("my_bet_moments", moments) as Moment[]).reverse();
    const closed = must("my_bets", over).filter((b) => lines[b.ticker]);
    const gone = closed.filter((b) => b.status === "lost");
    const legs = [...new Set(plain.map((m) => m.leg))];
    const [titles, ...lost] = await Promise.all([
      legs.length ? supabase.from("my_bet_legs").select("ticker, title").in("ticker", legs) : { data: [], error: null },
      ...gone.slice(0, LOST_READ).map((b) => loadMyBet(supabase, b.ticker, withTests)),
    ]);
    const title = new Map((titles.data ?? []).map((l) => [l.ticker as string, l.title as string | null]));
    const plays = plain.map((m) => asPlay(m, title.get(m.leg) ?? undefined));
    // A paid bet is money in hand, not money riding: its line is left out.
    const kept = Object.fromEntries(Object.entries(lines).filter(([k]) => !closed.some((b) => b.ticker === k && b.status !== "lost")));
    return {
      lost: lost.filter((d) => d !== null),
      tonight: {
        from, lines: kept, plays, paid: closed.length - gone.length,
        lost: gone.map((b) => {
          const d = lost.find((x) => x?.bet.k === b.ticker), end = secs(b.closed_at)!;
          return { k: b.ticker, put: Number(b.staked), opened: secs(b.opened_at ?? undefined), died: diedAt(d?.legs ?? [], d?.bet.miss ?? 0, plays, end) };
        }),
      },
    };
  } catch (e) {
    console.error(`tonight's graph: ${(e as Error).message}`);
    return null;
  }
}

/** Finished bets with their legs, for the faces in the history. One that can't be read is left out. */
export async function loadBetLegs(supabase: SupabaseClient, tickers: string[], withTests: boolean): Promise<BetDetail[]> {
  const out: BetDetail[] = [];
  for (let i = 0; i < tickers.length; i += 12) {
    const some = await Promise.all(tickers.slice(i, i + 12).map((k) => loadMyBet(supabase, k, withTests).catch((e: Error) => {
      console.error(e.message);
      return null;
    })));
    out.push(...some.filter((d) => d !== null));
  }
  return out;
}

/** One bet, or null when there is no such bet. */
export async function loadMyBet(supabase: SupabaseClient, ticker: string, withTests: boolean): Promise<BetDetail | null> {
  const { data, error } = await supabase.rpc("my_bet_detail", { p_ticker: ticker, p_tests: withTests });
  if (error) throw new Error(`my_bet_detail: ${error.message}`);
  return parseBetDetail(data);
}
