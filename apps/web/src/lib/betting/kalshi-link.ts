// Opening a parlay ticket on Kalshi (db/104; docs/superpowers/specs/2026-12-03-
// kalshi-combo-link-design.md). The worker finds or creates the combo and
// answers its kalshi.com page; the owner buys there, or not, by hand. The
// checklist links each leg's own market page. Nothing here bets.

import { kalshiUrl } from "@/lib/gameday/slate";

export type KalshiLink = {
  id: number;
  status: "queued" | "answered" | "refused" | "failed";
  url?: string;
  reason?: string;
};

/** The owner's latest "placed on Kalshi" mark, as the sheet shows it. */
export type Placement = { stake: number | null; payout: number | null; afterStart: boolean };

/** Whether the owner may ask again: never while a link is queued or answered (it is reused); after a
 *  refusal or a failure, yes (the key set later, a 429, a list that missed pass on a new tap; db/104
 *  bounds it at 20 in 10 minutes). */
export function canAsk(link: KalshiLink | null): boolean {
  return !link || link.status === "refused" || link.status === "failed";
}

/** A Kalshi event ticker's series: everything before its first "-". */
export function seriesOf(eventTicker: string): string {
  const i = eventTicker.indexOf("-");
  return i < 0 ? eventTicker : eventTicker.slice(0, i);
}

/** A leg's market page on kalshi.com (Game Day's form). */
export function legKalshiUrl(eventTicker: string): string {
  return kalshiUrl(seriesOf(eventTicker), eventTicker);
}

/** The combo's page, in the Kalshi app's own share form (an owner's shared link, Dec 3, 2026):
 *  `/markets/<series>/<slug>/<EVENT>?marketTicker=<MARKET>`. It opens every leg and side in the app
 *  (owner's phone, link 151) and in the website's combo slip. Without `marketTicker` it shows one
 *  leg, and `/combos?marketTicker=` opens the app's Combos tab empty. The series stands in for the
 *  game slug we don't have. The worker's stored `url` (db/104's CHECK allows no query string) is not
 *  what the button opens. */
export function comboKalshiUrl(eventTicker: string, marketTicker: string): string {
  const series = seriesOf(eventTicker).toLowerCase();
  return `https://kalshi.com/markets/${encodeURIComponent(series)}/${encodeURIComponent(series)}/`
    + `${encodeURIComponent(eventTicker)}?marketTicker=${encodeURIComponent(marketTicker)}`;
}

function amount(raw: string): number | null | undefined {
  const s = raw.trim().replace(/^\$/, "").replaceAll(",", "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

/** The two optional boxes, as db/104's CHECKs take them (stake $0.01–$10,000; payout > stake, ≤ $1,000,000). */
export function parsePlaced(
  stakeRaw: string,
  payoutRaw: string,
): { stake: number | null; payout: number | null } | { error: string } {
  const stake = amount(stakeRaw);
  const payout = amount(payoutRaw);
  if (stake === undefined || (stake !== null && (stake < 0.01 || stake > 10000))) {
    return { error: "Stake $0.01 to $10,000." };
  }
  if (payout === undefined || (payout !== null && (payout <= 0 || payout > 1000000))) {
    return { error: "Payout if it hits: up to $1,000,000." };
  }
  if (stake !== null && payout !== null && payout <= stake) {
    return { error: "Payout if it hits has to be more than the stake." };
  }
  return { stake, payout };
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function placedText(p: Placement): string {
  const parts = ["Placed on Kalshi"];
  if (p.stake !== null && p.payout !== null) parts.push(`${money.format(p.stake)} to pay ${money.format(p.payout)}`);
  else if (p.stake !== null) parts.push(money.format(p.stake));
  else if (p.payout !== null) parts.push(`pays ${money.format(p.payout)}`);
  if (p.afterStart) parts.push("marked after start");
  return parts.join(" · ");
}
