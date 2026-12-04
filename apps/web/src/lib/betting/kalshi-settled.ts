import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sideValues, yesValue, type KalshiMarket } from "./kalshi-settled-parse";

// "Lost" as soon as a leg loses (owner, Dec 3). For the open tickets the page
// shows: each ticket's legs from its commitment (owner read policy, db/020), then
// Kalshi's public, keyless GET /markets?tickers=... for which of them it has
// settled. 60 s in Next's data cache; nothing is stored, and the ticket's
// outcome and pnl still come from the resolution. Nothing here bets.

const BASE = "https://api.elections.kalshi.com/trade-api/v2";
const TIMEOUT_MS = 6_000;
const HEADERS = { Accept: "application/json", "User-Agent": "valemont/1.0" };
const PER_CALL = 100;
export const SETTLED_TICKETS_MAX = 60;

async function yesValues(tickers: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (let i = 0; i < tickers.length; i += PER_CALL) {
    const chunk = tickers.slice(i, i + PER_CALL);
    try {
      const res = await fetch(`${BASE}/markets?limit=${PER_CALL}&tickers=${chunk.map(encodeURIComponent).join(",")}`,
        { headers: HEADERS, next: { revalidate: 60 }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { markets?: (KalshiMarket & { ticker?: unknown })[] };
      for (const m of body.markets ?? []) {
        const v = yesValue(m);
        if (typeof m.ticker === "string" && v !== null) out[m.ticker] = v;
      }
    } catch (e) {
      console.error(`parlays: Kalshi settlements failed: ${(e as Error).message}`);
    }
  }
  return out;
}

/** Each requested ticket's side values in leg order (sideValues), by ticket id. */
export async function loadSettledLegs(supabase: SupabaseClient, ids: number[]): Promise<Record<string, (number | null)[]>> {
  if (!ids.length) return {};
  const { data, error } = await supabase.from("commitments").select("id, legs:payload->legs").in("id", ids);
  if (error) throw new Error(`commitments: ${error.message}`);
  const rows = (data ?? []) as { id: number; legs: unknown }[];
  const legsOf = new Map(rows.map((r) => [Number(r.id), Array.isArray(r.legs) ? (r.legs as unknown[]) : []]));
  const tickers = [...new Set([...legsOf.values()].flat()
    .map((l) => (l && typeof l === "object" ? (l as { market_ticker?: unknown }).market_ticker : null))
    .filter((t): t is string => typeof t === "string"))];
  const yes = await yesValues(tickers);
  return Object.fromEntries([...legsOf].map(([id, legs]) => [String(id), sideValues(legs, yes)]));
}
