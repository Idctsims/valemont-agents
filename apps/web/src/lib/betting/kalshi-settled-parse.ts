// Kalshi's settlement of each parlay leg's market, read from its public
// GET /markets?tickers=... (kalshi-settled.ts), so a ticket shows "Lost" as soon
// as one leg loses (owner, Dec 3). Display only: the ticket's outcome and pnl
// still come from the resolution. Pure: no I/O.

export type KalshiMarket = { status?: unknown; result?: unknown; settlement_value_dollars?: unknown };

/** The market's YES value once Kalshi has settled it (status finalized or settled), else null.
 *  A fair-price settlement carries its value; yes/no without one are 1/0. */
export function yesValue(m: KalshiMarket): number | null {
  if (m.status !== "finalized" && m.status !== "settled") return null;
  const v = typeof m.settlement_value_dollars === "string" ? Number(m.settlement_value_dollars) : NaN;
  if (m.result === "yes" || m.result === "no") {
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : m.result === "yes" ? 1 : 0;
  }
  if (m.result === "scalar" && Number.isFinite(v) && v >= 0 && v <= 1) return v;
  return null;
}

/** Each leg's side value in the ticket's own leg order (commitments.payload.legs), or null. */
export function sideValues(legs: unknown[], yes: Record<string, number>): (number | null)[] {
  return legs.map((l) => {
    if (!l || typeof l !== "object") return null;
    const { market_ticker: t, side } = l as { market_ticker?: unknown; side?: unknown };
    if (typeof t !== "string" || !(t in yes)) return null;
    const v = yes[t];
    if (side === "yes") return v;
    if (side === "no") return Math.round((1 - v) * 10000) / 10000;
    return null;
  });
}
