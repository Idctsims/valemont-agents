import { ago } from "@/lib/feed/types";

// My Bets (docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md §5): the
// owner's REAL Kalshi bets, as db/110's my_bets_page returns them. The database
// does every sum; this file only turns the answer into words.

export type BetSide = "yes" | "no";
export type BetStatus = "open" | "won" | "lost" | "sold" | "settled";
export type MyBetLeg = { m: string; e: string; s: BetSide; t?: string; g?: string };
export type MyBetTicket = { id?: number; tier?: string; d: string };
export type MyBet = {
  k: string; st: BetStatus; s?: BetSide; t?: string; l?: string;
  /** contracts, average price, fees */
  n: number; px?: number; fees: number;
  staked: number; back: number;
  /** Profit; absent while open, and when the trades can't explain it. */
  pl?: number;
  risk?: number; win?: number; made?: number;
  o?: string; c?: string; note?: string;
  combo?: true; legs?: MyBetLeg[]; miss?: number; ticket?: MyBetTicket;
};
export type Totals = { pl: number; staked: number; back: number; fees: number; n: number; won: number };
export const PERIODS = ["week", "month", "all"] as const;
export type Period = (typeof PERIODS)[number];
const STATES = ["not_connected", "connected", "refused", "failed"] as const;
export type AccountState = { s: (typeof STATES)[number]; why?: string; at?: string };
export type MyBetsPage = {
  as_of: string; state: AccountState; totals: Record<Period, Totals>; risk: number;
  open: MyBet[]; days: { d: string; pl: number; bets: MyBet[] }[];
  checks: number; uncounted: number; more: boolean;
};

/** Read every five minutes, so half an hour without one is worth saying. */
const STALE_MS = 30 * 60_000;

export function parseMyBets(raw: unknown): MyBetsPage {
  const p = raw as MyBetsPage | null;
  if (!p || typeof p !== "object" || !Array.isArray(p.open) || !Array.isArray(p.days) || !STATES.includes(p.state?.s)
      || PERIODS.some((k) => typeof p.totals?.[k]?.pl !== "number")) {
    throw new Error("my_bets_page answered in a shape this page doesn't know");
  }
  return p;
}

export function money(x: number): string {
  return `$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "+$21.20", "−$3.00" (a real minus), "$0.00". */
export function signedMoney(x: number): string {
  const m = money(x);
  return m === "$0.00" ? m : `${x < 0 ? "−" : "+"}${m}`;
}

export function price(px: number | undefined): string {
  return px == null ? "unknown" : `${Math.round(px * 1000) / 10}¢`;
}

const sideWord = (s: BetSide) => (s === "yes" ? "Yes" : "No");

export function title(b: MyBet): string {
  if (b.combo) return b.legs?.length ? `Combo · ${b.legs.length} leg${b.legs.length === 1 ? "" : "s"}` : "Combo";
  return b.l ?? b.t ?? b.k;
}

/** Always says the side: Kalshi words Yes and No of one market the same way. */
export function subtitle(b: MyBet): string {
  if (b.combo) {
    const legs = b.legs ?? [];
    const names = legs.slice(0, 2).map((l) => `${l.s === "no" ? "No: " : ""}${l.t ?? l.m}`).join(", ");
    const words = legs.length > 2 ? `${names} +${legs.length - 2} more` : names;
    return [b.s === "no" && "Bet against it", words].filter(Boolean).join(" · ");
  }
  return [b.s && sideWord(b.s), b.l && b.t].filter(Boolean).join(" · ");
}

export function legWords(l: MyBetLeg): { side: string; text: string; game: string | null } {
  return { side: sideWord(l.s), text: l.t ?? l.m, game: l.g ?? null };
}

export function missWords(miss: number | undefined): string {
  if (miss == null) return "Legs needed to win: unknown";
  if (miss === 0) return "Every leg must hit";
  return miss === 1 ? "Pays with 1 miss" : `Pays with up to ${miss} misses`;
}

const STATUS: Record<BetStatus, string> = { open: "Open", won: "Won", lost: "Lost", sold: "Sold", settled: "Settled" };
export function statusWord(s: BetStatus): string {
  return STATUS[s];
}

export function dayName(d: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${d}T00:00:00Z`)).replace(",", "");
}

export function clock(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));
}

const TIER: Record<string, string> = { safer: "Safer", mid: "Mid", lotto: "Lotto" };
export function ticketWords(t: MyBetTicket | undefined): { text: string; href: string | null } | null {
  if (!t) return null;
  if (t.tier === "target") return { text: `From a Bet $X ticket, ${dayName(t.d)}`, href: null };
  return { text: `From the ${TIER[t.tier ?? ""] ?? "parlay"} ticket, ${dayName(t.d)}`, href: `/betting/parlays?day=${t.d}` };
}

const since = (at: string, now: number) => (now - Date.parse(at) < 90_000 ? "just now" : ago(at, now));

export function stateLine(s: AccountState, now: string): { text: string; bad: boolean } {
  const t = Date.parse(now);
  const read = s.at ? `What's below was read ${since(s.at, t)}.` : "Nothing has been read yet.";
  if (s.s === "not_connected") {
    return s.at ? { text: `Kalshi is no longer connected. ${read}`, bad: true } : { text: "Kalshi isn't connected yet.", bad: false };
  }
  if (s.s === "refused") return { text: `Kalshi refused the key. ${read}`, bad: true };
  if (s.s === "failed" || !s.at) return { text: `The last read of Kalshi failed. ${read}`, bad: true };
  if (t - Date.parse(s.at) > STALE_MS) {
    return { text: `Kalshi hasn't been read for ${ago(s.at, t).replace(" ago", "")}. What's below may be out of date.`, bad: true };
  }
  return { text: `Kalshi, read ${since(s.at, t)}`, bad: false };
}
