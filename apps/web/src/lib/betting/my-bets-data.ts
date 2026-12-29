import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { trackedPoints, type WorthPoint } from "@/lib/betting/bet-worth-points";
import { asAlertStep, parseNight, type AlertStep, type Night } from "@/lib/betting/live-bets";
import { parseBetDetail, parseMyBets, type BetDetail, type MyBet, type MyBetsHome, type Show } from "@/lib/betting/my-bets";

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

/** The worth the worker has written down for a bet, a point each time it moved. null: too little to draw. */
export async function loadTracked(supabase: SupabaseClient, bet: MyBet, withTests: boolean, now: number): Promise<WorthPoint[] | null> {
  const { data, error } = await supabase.rpc("my_bet_worth", { p_ticker: bet.k, p_tests: withTests });
  if (error) {
    console.error(`my_bet_worth: ${error.message}`);
    return null;
  }
  return trackedPoints(bet, data, now);
}

/** One bet, or null when there is no such bet. */
export async function loadMyBet(supabase: SupabaseClient, ticker: string, withTests: boolean): Promise<BetDetail | null> {
  const { data, error } = await supabase.rpc("my_bet_detail", { p_ticker: ticker, p_tests: withTests });
  if (error) throw new Error(`my_bet_detail: ${error.message}`);
  return parseBetDetail(data);
}
