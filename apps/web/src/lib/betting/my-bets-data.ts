import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { parseBetDetail, parseMyBets, type BetDetail, type MyBetsHome, type Show } from "@/lib/betting/my-bets";

/** The My Bets page (db/111). Real bets, or with a verified test marker the
 *  fixtures instead: never both. Throws: a money page never shows a guess. */
export async function loadMyBets(supabase: SupabaseClient, withTests: boolean, show: Show, limit: number): Promise<MyBetsHome> {
  const { data, error } = await supabase.rpc("my_bets_home", { p_tests: withTests, p_show: show, p_limit: limit });
  if (error) throw new Error(`my_bets_home: ${error.message}`);
  return parseMyBets(data);
}

/** One bet, or null when there is no such bet. */
export async function loadMyBet(supabase: SupabaseClient, ticker: string, withTests: boolean): Promise<BetDetail | null> {
  const { data, error } = await supabase.rpc("my_bet_detail", { p_ticker: ticker, p_tests: withTests });
  if (error) throw new Error(`my_bet_detail: ${error.message}`);
  return parseBetDetail(data);
}
