import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { parseMyBets, type MyBetsPage } from "@/lib/betting/my-bets";

/** The My Bets page (db/110). Real bets, or with a verified test marker the
 *  fixtures instead: never both. Throws: a money page never shows a guess. */
export async function loadMyBets(supabase: SupabaseClient, withTests: boolean): Promise<MyBetsPage> {
  const { data, error } = await supabase.rpc("my_bets_page", { p_tests: withTests });
  if (error) throw new Error(`my_bets_page: ${error.message}`);
  return parseMyBets(data);
}
