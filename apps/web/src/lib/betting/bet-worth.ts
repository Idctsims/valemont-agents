import "server-only";

import type { MyBet } from "./my-bets";
import { worthPoints, worthReads, type WorthPoint } from "./bet-worth-points";

// What a bet was worth over time: the price its market last traded at, from
// Kalshi's public data (no key), times the contracts held. Settled markets move
// to Kalshi's archive after a few weeks, under a different path and shape.
// Test bets never fetch. null: not enough trading to draw.

const BASE = "https://api.elections.kalshi.com/trade-api/v2";
const TIMEOUT_MS = 6_000;
const HEADERS = { Accept: "application/json", "User-Agent": "valemont/1.0" };

export async function loadWorth(bet: MyBet, now: number): Promise<WorthPoint[] | null> {
  if (bet.k.startsWith("E2E-")) return null;
  const read = worthReads(bet, now);
  if (!read) return null;
  for (const path of read.paths) {
    try {
      const res = await fetch(`${BASE}${path}`, {
        headers: HEADERS, next: { revalidate: bet.st === "open" ? 60 : 86_400 }, signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 404) continue;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { candlesticks?: unknown };
      if (Array.isArray(body.candlesticks) && body.candlesticks.length) return worthPoints(bet, body.candlesticks, now);
    } catch (e) {
      console.error(`my bets: Kalshi prices failed: ${(e as Error).message}`);
      return null;
    }
  }
  return null;
}
