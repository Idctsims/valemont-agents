import { ago } from "@/lib/feed/types";
import { inferLeg, legLive, legWords, matchupLong, type GameLive, type LegLive, type ParlayGame, type ParlayLeg } from "./parlays";

// My Bets: the owner's REAL Kalshi bets, as db/111's my_bets_home and
// my_bet_detail return them (design: apps/web/design-mocks/my-bets-mock.html).
// The database does every sum; this file only turns the answer into words.

export type BetSide = "yes" | "no";
export type BetStatus = "open" | "won" | "lost" | "sold" | "settled";
export type BetGroup = "won" | "cash" | "lost";
export type MyBetTicket = { id?: number; tier?: string; d: string };
export type MyBet = {
  k: string; st: BetStatus; g?: BetGroup; s?: BetSide; t?: string; l?: string;
  /** contracts, average price, fees */
  n: number; px?: number; fees: number;
  staked: number; back: number;
  /** Profit; absent while open, and when the trades can't explain it. */
  pl?: number;
  risk?: number; win?: number; made?: number;
  o?: string; c?: string; note?: string;
  combo?: true; miss?: number; ticket?: MyBetTicket;
};
/** A leg as the Parlays page reads one, with its market, Kalshi's final figure and when it settled. */
export type BetLeg = ParlayLeg & { m: string; final?: string; at?: number };
export type BetDetail = { bet: MyBet; legs: BetLeg[]; games: Record<string, ParlayGame> };
/** A finished bet in the history. n, hit, missed: its legs. */
export type DoneBet = {
  k: string; g: BetGroup; st: BetStatus; s?: BetSide; staked: number; back: number; pl?: number; note?: string;
  combo?: true; t?: string; l?: string; n?: number; hit?: number; missed?: number;
};
export type BetDay = { d: string; pl: number; lost_n: number; lost_pl: number; bets: DoneBet[] };
export type CurveDay = { d: string; pl: number; up?: number };
export type Totals = { pl: number; staked: number; back: number; fees: number; n: number; won: number };
export const PERIODS = ["week", "month", "all"] as const;
export type Period = (typeof PERIODS)[number];
export const SHOWS = ["all", "won", "cash", "lost"] as const;
export type Show = (typeof SHOWS)[number];
const STATES = ["not_connected", "connected", "refused", "failed"] as const;
export type AccountState = { s: (typeof STATES)[number]; why?: string; at?: string };
export type MyBetsHome = {
  as_of: string; today: string; state: AccountState; totals: Record<Period, Totals>; curve: CurveDay[];
  facts: { near: number; near_of: number; cash_n: number; cash_pl: number; best?: { k: string; pl: number; n?: number }; fees: number };
  counts: Record<Show, number>; risk: number; open: BetDetail[]; days: BetDay[];
  checks: number; uncounted: number; more: boolean;
};

/** Read every five minutes, so half an hour without one is worth saying. */
const STALE_MS = 30 * 60_000;
export const PAGE_BETS = 60;

export function asShow(x: string | undefined): Show {
  return (SHOWS as readonly string[]).includes(x ?? "") ? (x as Show) : "all";
}

/** How many bets to list: "Show older days" asks for more, up to the database's own limit. */
export function asLimit(x: string | undefined): number {
  const n = Number(x);
  return Number.isInteger(n) && n > PAGE_BETS ? Math.min(n, 5000) : PAGE_BETS;
}

export function parseBetDetail(raw: unknown): BetDetail | null {
  if (raw == null) return null;
  const d = raw as BetDetail;
  if (typeof d.bet?.k !== "string" || typeof d.bet.staked !== "number" || !Array.isArray(d.legs) || !d.games) {
    throw new Error("my_bet_detail answered in a shape this page doesn't know");
  }
  return { ...d, legs: d.legs.map((l) => readLeg(l, l.g ? d.games[l.g] : undefined)) };
}

export function parseMyBets(raw: unknown): MyBetsHome {
  const p = raw as MyBetsHome | null;
  if (!p || typeof p !== "object" || !Array.isArray(p.open) || !Array.isArray(p.days) || !Array.isArray(p.curve)
      || !STATES.includes(p.state?.s) || !p.facts || !p.counts || PERIODS.some((k) => typeof p.totals?.[k]?.pl !== "number")) {
    throw new Error("my_bets_home answered in a shape this page doesn't know");
  }
  return { ...p, open: p.open.map((o) => parseBetDetail(o)!) };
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

/** A bet on one market. Always says the side: Kalshi words Yes and No of one market the same way. */
export function subject(b: Pick<DoneBet, "k" | "s" | "t" | "l">): string {
  return `${b.s ? `${sideWord(b.s)}: ` : ""}${b.l ?? b.t ?? b.k}`;
}

export function missWords(miss: number | undefined): string {
  if (miss == null) return "Unknown";
  if (miss === 0) return "Every leg";
  return miss === 1 ? "All but 1 leg" : `All but ${miss} legs`;
}

export function dayName(d: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${d}T00:00:00Z`));
}

/** "Nov 30". */
export function shortDay(d: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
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

// --------------------------------------------------------------------------- legs

/** Kalshi's wordings the Parlays phrasebook doesn't know, put the way it does. */
export function cleanTitle(label: string, series = ""): string {
  let s = label.trim().replace(/^Full Game:\s*/i, "").replace(/\s*\(Protected\)$/i, "").replace(/\?$/, "");
  s = s.replace(/^Will (.+?) score over ([\d.]+) (points|goals|runs)$/i, "$1 over $2 $3").replace(/: (Double|Triple) Double$/i, (_, w: string) => ` ${w.toLowerCase()}-double`)
    .replace(/^Will over ([\d.]+) (points|goals|runs) be scored$/i, "Over $1 $2").replace(/^(.+?) is the result$/i, "$1 wins")
    .replace(/((?:^| )over [\d.]+ (?:points|goals|runs)) scored$/i, "$1");
  // A game market's own label is just the team ("Lakers").
  return /GAME$/.test(series) && !/ (wins|win)\b/i.test(s) ? `${s} wins` : s;
}

/** The leg in the Parlays page's fields. Its series says it is the full game (KXNBASPREAD, never
 *  KXNBA1HSPREAD), which a title alone cannot, so its score may be counted live. */
export function readLeg(l: BetLeg, game?: ParlayGame): BetLeg {
  const series = l.m.replace(/^E2E-(?=KX)/, "").split("-")[0];
  const x = inferLeg({ ...l, label: cleanTitle(l.label, series) }, game) as BetLeg;
  return x.kind === "game_line" && /^KX[A-Z]+(GAME|SPREAD|TOTAL)$/.test(series) ? { ...x, inferred: undefined } : x;
}

/** The figure a prop ended on, from Kalshi's final value ("6", "10 receiving yards", "Name: 0 steals"). */
export function finalCount(final: string | undefined): number | undefined {
  const m = /^(?:[^:]+: )?(\d+)(?: [a-z][a-z +,]*)?$/i.exec(final?.trim() ?? "");
  return m ? Number(m[1]) : undefined;
}

/** "6+ assists", "3 or fewer threes": spelled out, where the Parlays cards abbreviate. */
function propWords(l: BetLeg): string | undefined {
  const stat = l.stat?.replace(/\s*\(protected\)$/, "");
  if (!stat || stat.startsWith("combined") || typeof l.line !== "number") return undefined;
  const need = Math.floor(l.line) + 1;
  return l.side === "yes" ? `${need}+ ${stat}` : need === 1 ? `No ${stat}` : `${need - 1} or fewer ${stat}`;
}

export type LegLine = { title: string; detail: string; short?: number };

/** A leg in words: "Josh Giddey", "6+ ast, finished with 9". short: how far a missed "N+" fell short. */
export function legLine(l: BetLeg, game?: ParlayGame): LegLine {
  const w = legWords(l, game);
  const over = l.res !== undefined;
  if (l.res !== undefined && l.res !== 0 && l.res !== 1) {
    return { title: w.title, detail: [w.detail, "settled at a fair price"].filter(Boolean).join(", ") };
  }
  if (l.kind === "prop") {
    const need = typeof l.line === "number" ? Math.floor(l.line) + 1 : undefined;
    const count = over && need !== undefined ? finalCount(l.final) : undefined;
    const short = l.res === 0 && l.side === "yes" && count !== undefined && need !== undefined && need > count ? need - count : undefined;
    return { title: w.title, detail: [propWords(l) ?? w.detail, count !== undefined ? `finished with ${count}` : !over && w.game].filter(Boolean).join(", "), ...(short ? { short } : {}) };
  }
  const { home, away } = game?.sc ?? {};
  if (over && game?.st === "final" && home !== undefined && away !== undefined) {
    const mine = l.sd === "home" ? home : away, theirs = l.sd === "home" ? away : home;
    if (l.sd && !l.per) return { title: w.title, detail: `${mine > theirs ? "Won" : mine < theirs ? "Lost" : "Tied"} ${mine} to ${theirs}` };
    return { title: w.title, detail: `${matchupLong(game, undefined) ?? "Final"}, ${away} to ${home}` };
  }
  return { title: w.title, detail: [w.detail, over && /^\d+-\d+$/.test(l.final ?? "") && l.final].filter(Boolean).join(", ") };
}

export type LegCount = { n: number; hit: number; missed: number };
export const countLegs = (legs: Pick<BetLeg, "res">[]): LegCount =>
  ({ n: legs.length, hit: legs.filter((l) => l.res === 1).length, missed: legs.filter((l) => l.res === 0).length });

/** An open bet's legs by where they stand, each with its live count. */
export function standing(d: BetDetail, live: Record<string, GameLive>, now: number): {
  playing: [BetLeg, LegLive][]; later: [BetLeg, LegLive][]; over: [BetLeg, LegLive][];
} {
  const out = { playing: [] as [BetLeg, LegLive][], later: [] as [BetLeg, LegLive][], over: [] as [BetLeg, LegLive][] };
  for (const l of d.legs) {
    const key = l.g ? String(l.g) : l.gk ? `k:${l.gk}` : undefined;
    const game = l.g ? d.games[l.g] : key ? live[key]?.game : undefined;
    const st = legLive(l, game, key ? live[key] : undefined, now);
    out[["hit", "miss", "settled", "cleared", "busted"].includes(st.state) ? "over" : st.state === "pre" ? "later" : "playing"].push([l, st]);
  }
  out.later.sort((a, b) => (a[0].start ?? Infinity) - (b[0].start ?? Infinity));
  return out;
}

// --------------------------------------------------------------------------- one bet in words

const legsWord = (n: number) => `${n} leg${n === 1 ? "" : "s"}`;

/** Under a win or a cash-out: "$1.00 became $14.90. All 5 legs hit". */
export function doneLine(b: DoneBet): string {
  const legs = b.n == null ? subject(b)
    : (b.hit ?? 0) === b.n ? `All ${legsWord(b.n)} hit`
      : (b.hit ?? 0) + (b.missed ?? 0) === b.n ? `${b.hit} of ${legsWord(b.n)} hit` : legsWord(b.n);
  return `${money(b.staked)} became ${money(b.back)}. ${legs}`;
}

export function betTitle(b: MyBet): string {
  if (b.st === "open") return `${money(b.risk ?? b.staked)} to win ${money(b.win ?? 0)}`;
  if (b.pl == null) return "Not counted";
  if (b.g === "cash") return `Cashed out ${signedMoney(b.pl)}`;
  if (money(b.pl) === "$0.00") return "Broke even";
  return `${b.pl < 0 ? "Lost" : "Won"} ${money(b.pl)}`;
}

/** The sentence under a finished bet's title. */
export function betSentence({ bet: b, legs, games }: BetDetail): string {
  const c = countLegs(legs);
  const became = `${money(b.staked)} became ${money(b.back)}.`;
  if (!b.combo) return [`${subject(b)}.`, b.g !== "lost" && became].filter(Boolean).join(" ");
  if (b.g === "cash") return `You put in ${money(b.staked)} and took ${money(b.back)}.`;
  if (b.s !== "yes") return ["A bet against this combo.", b.g === "won" && became].filter(Boolean).join(" ");
  const known = c.n > 0 && c.hit + c.missed === c.n;
  if (!known) return b.g === "won" ? became : `${legsWord(c.n)}.`;
  if (b.g === "won") return `${c.missed ? `${c.hit} of ${legsWord(c.n)} hit` : `All ${legsWord(c.n)} hit`}. ${became}`;
  const missed = legs.filter((l) => l.res === 0);
  if (missed.length !== 1) return `${c.hit} of ${legsWord(c.n)} hit. ${missed.length} missed.`;
  const l = missed[0], line = legLine(l, l.g ? games[l.g] : undefined);
  const name = l.kind === "prop" && l.who ? l.who : `“${line.title}”`;
  return `${c.hit} of ${legsWord(c.n)} hit. ${name} was the only leg that missed${line.short ? `, ${line.short} short` : ""}.`;
}

/** What a cash-out gave up or saved. Only when every leg has settled yes or no, on the Yes side. */
export function cashVerdict({ bet: b, legs }: BetDetail): string | null {
  if (b.g !== "cash" || b.st !== "sold" || !b.combo || b.s !== "yes" || !legs.length) return null;
  const c = countLegs(legs);
  const allowed = b.miss ?? 0;
  if (c.missed > allowed) return `Held to the end, this bet would have lost. Cashing out kept ${money(b.back)}.`;
  if (c.hit + c.missed === c.n && (b.miss != null || c.missed === 0)) return `Held to the end, this bet would have paid ${money(b.n)}. You took ${money(b.back)}.`;
  return null;
}

/** "5 of 10 legs in, 3 playing now", "4 legs, first game 7:15 PM" (when: a start in words). */
export function openNote(s: ReturnType<typeof standing>, when: (at: number) => string): string {
  const n = s.playing.length + s.later.length + s.over.length;
  const inn = s.over.filter(([, x]) => x.state === "hit" || x.state === "cleared").length;
  const out = s.over.filter(([, x]) => x.state === "miss" || x.state === "busted").length;
  const next = s.later.find(([l]) => l.start !== undefined)?.[0].start;
  if (!s.over.length && !s.playing.length) return `${legsWord(n)}${next ? `, first game ${when(next)}` : ""}`;
  return [`${inn} of ${legsWord(n)} in`, out && `${out} missed`, s.playing.length && `${s.playing.length} playing now`,
    !s.playing.length && next && `next game ${when(next)}`].filter(Boolean).join(", ");
}

// --------------------------------------------------------------------------- the profit line

export type CurvePoint = { d: string; pl: number; up?: number; v: number };

/** Every day of the period, betting or not, with the running total. All time starts at the first bet to finish. */
export function curvePoints(curve: CurveDay[], today: string, period: Period): CurvePoint[] {
  const by = new Map(curve.map((c) => [c.d, c]));
  const DAY = 86_400_000, end = Date.parse(today);
  const first = curve[0] ? Date.parse(curve[0].d) : end;
  const from = period === "week" ? end - 6 * DAY : period === "month" ? end - 29 * DAY : Math.min(first, end);
  const out: CurvePoint[] = [];
  let v = 0;
  for (let t = from; t <= end; t += DAY) {
    const d = new Date(t).toISOString().slice(0, 10), c = by.get(d);
    v += c?.pl ?? 0;
    out.push({ d, pl: c?.pl ?? 0, v, ...(c?.up ? { up: c.up } : {}) });
  }
  return out;
}

/** Closest first: the fewest legs missed, then the longest bet. */
export function byCloseness(bets: DoneBet[]): DoneBet[] {
  return [...bets].sort((a, b) => (a.missed ?? 999) - (b.missed ?? 999) || (b.n ?? 0) - (a.n ?? 0));
}

/** The bet on kalshi.com: a combo market's event is its ticker without the last part. */
export function kalshiTickers(k: string): { event: string; market: string } {
  return { event: k.includes("-") ? k.slice(0, k.lastIndexOf("-")) : k, market: k };
}
