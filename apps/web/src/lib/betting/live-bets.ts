import {
  dayName, legLine, money, readLeg, signedMoney, standing, type BetDetail, type BetLeg, type LegLine, type MyBet, type MyBetsHome,
} from "./my-bets";
import { legKey, type GameLive, type LegLive } from "./parlays";

// What the open bets are worth right now (db/112's my_bets_live, priced every
// minute by the worker from Kalshi's public prices). This file reads the answer
// and arranges the page; every chance and every worth is the worker's.

/** c chance, w worth, x Kalshi's posted price for the whole bet after its fee, at when priced (epoch
 *  seconds), l each leg's chance by "market:side". c and w absent: it couldn't be priced. */
export type BetNow = { c?: number; w?: number; x?: number; at: number; l: Record<string, number> };
/** A leg that moved the bets: d dollars, its chance was -> p, t its title. */
export type Play = { id: number; at: number; m: string; s: "yes" | "no"; k: "in" | "out" | "up" | "down"; was: number; p: number; d: number; t?: string };
export type Night = { bets: Record<string, BetNow>; night: Play[] };

/** When a bet first alerts: this many times what was put in. "0" is off (db/113). */
export const ALERT_STEPS = ["0", "2", "3", "5"] as const;
export type AlertStep = (typeof ALERT_STEPS)[number];
export const asAlertStep = (x: unknown): AlertStep | null => ALERT_STEPS.find((s) => s === String(x)) ?? null;
export function alertWords(s: AlertStep): string {
  const n = Number(s);
  return n ? `When a bet is worth ${n}, ${n * 2} and ${n * 4} times what you put in, or Kalshi has a good offer.` : "You won't get any.";
}

export function parseNight(raw: unknown): Night {
  const n = raw as Night | null;
  if (!n || typeof n !== "object" || !n.bets || typeof n.bets !== "object" || Array.isArray(n.bets) || !Array.isArray(n.night)
      || Object.values(n.bets).some((b) => typeof b?.at !== "number" || !b.l)) {
    throw new Error("my_bets_live answered in a shape this page doesn't know");
  }
  return { bets: n.bets, night: n.night };
}

/** "28%", "4.3%", "<1%", ">99%": certain only when it is. */
export function pct(p: number): string {
  if (p >= 1) return "100%";
  if (p <= 0) return "0%";
  if (p < 0.01) return "<1%";
  if (p > 0.99) return ">99%";
  const n = p * 100;
  return `${n < 9.95 ? n.toFixed(1).replace(/\.0$/, "") : Math.round(n)}%`;
}

/** Kalshi has called a leg before our own record has: the leg takes its result. */
export function withNow(d: BetDetail, now: BetNow | undefined): BetDetail {
  if (!now || d.bet.st !== "open") return d;
  return { ...d, legs: d.legs.map((l) => {
    const p = l.res === undefined ? now.l[`${l.m}:${l.side}`] : undefined;
    return p === 1 || p === 0 ? { ...l, res: p } : l;
  }) };
}

export type Fate = "on" | "won" | "out";

/** An open bet Kalshi has yet to pay: still on, already won, or already lost. */
export function fate(b: MyBet, s: ReturnType<typeof standing>, now: BetNow | undefined): Fate {
  if (now?.c === 0) return "out";
  if (now?.c === 1) return "won";
  if (!b.combo || b.s !== "yes" || b.miss == null) return "on";
  const missed = s.over.filter(([, x]) => x.state === "miss" || x.state === "busted").length;
  if (missed > b.miss) return "out";
  const sure = s.over.length > 0 && !s.playing.length && !s.later.length;
  return sure && s.over.every(([, x]) => x.state === "hit" || x.state === "cleared") ? "won" : "on";
}

export type LiveBet = { d: BetDetail; s: ReturnType<typeof standing>; now?: BetNow; fate: Fate };
/** A leg playing now: v what the bets on it are worth together, n how many. */
export type Ride = { leg: BetLeg; st: LegLive; d: BetDetail; p?: number; v: number; n: number };
export type LivePage = {
  playing: boolean;
  /** Won and still on, the most worth first. */
  bets: LiveBet[];
  out: LiveBet[];
  worth: number; staked: number;
  /** Bets with no worth to add. */
  unpriced: number;
  ride: Ride[];
  /** When the oldest price here was read, if that is too long ago. */
  stale?: number;
};

/** The worker prices at least every five minutes. */
const STALE_S = 12 * 60;

export const byChance = (now: BetNow | undefined) => (a: [BetLeg, LegLive], b: [BetLeg, LegLive]) =>
  (now?.l[`${a[0].m}:${a[0].side}`] ?? 1) - (now?.l[`${b[0].m}:${b[0].side}`] ?? 1);

export function livePage(open: BetDetail[], night: Night | null, live: Record<string, GameLive>, now: number): LivePage {
  const all = open.map((raw): LiveBet => {
    const at = night?.bets[raw.bet.k];
    const d = withNow(raw, at), s = standing(d, live, now);
    s.playing.sort(byChance(at));
    return { d, s, now: at, fate: fate(d.bet, s, at) };
  });
  const value = (x: LiveBet) => (x.fate === "won" ? x.d.bet.win ?? x.now?.w : x.now?.w);
  const bets = all.filter((x) => x.fate !== "out").sort((a, b) => (value(b) ?? -1) - (value(a) ?? -1));
  const ride = new Map<string, Ride>();
  for (const x of bets) {
    if (x.fate !== "on" || (x.d.bet.combo && x.d.bet.s !== "yes")) continue;
    for (const [leg, st] of x.s.playing) {
      const k = `${leg.m}:${leg.side}`, r = ride.get(k);
      const v = value(x) ?? 0;
      if (r) { r.v += v; r.n += 1; } else ride.set(k, { leg, st, d: x.d, p: x.now?.l[k], v, n: 1 });
    }
  }
  const priced = bets.filter((x) => value(x) !== undefined);
  const oldest = Math.min(...bets.flatMap((x) => (x.now ? [x.now.at] : [])));
  return {
    playing: bets.some((x) => x.fate === "on" && x.s.playing.length > 0),
    bets, out: all.filter((x) => x.fate === "out"),
    worth: priced.reduce((n, x) => n + value(x)!, 0), staked: priced.reduce((n, x) => n + (x.d.bet.risk ?? x.d.bet.staked), 0),
    unpriced: bets.length - priced.length,
    ride: [...ride.values()].sort((a, b) => b.v - a.v || b.n - a.n).slice(0, 4),
    ...(now - oldest > STALE_S && Number.isFinite(oldest) ? { stale: oldest } : {}),
  };
}

/** Today's finished losses, which left "Your bets" for the history below. */
export function lostToday(page: Pick<MyBetsHome, "days" | "today">): { n: number; pl: number } | null {
  const d = page.days.find((x) => x.d === page.today);
  return d && d.lost_n > 0 ? { n: d.lost_n, pl: d.lost_pl } : null;
}

/** "Sam Carter up to 84%", "25+ points": what a play was, from the leg's own words. */
export function playWords(p: Play, games: { d: BetDetail; leg: BetLeg }[]): { text: string; detail: string; leg: BetLeg; d?: BetDetail } {
  const on = games.find((x) => x.leg.m === p.m && x.leg.side === p.s);
  const leg = on?.leg ?? readLeg({ m: p.m, side: p.s, label: p.t ?? p.m });
  // Never its result line ("finished with 9"): the play's own words say what happened.
  const line: LegLine = legLine({ ...leg, res: undefined, final: undefined }, leg.g ? on?.d.games[leg.g] : undefined);
  const who = leg.kind === "prop" && !!leg.who;                   // "Sam Carter is in", but "Boston wins: in"
  const said = p.k === "in" || p.k === "out" ? `${who ? "is " : ""}${p.k}` : `${p.k} to ${pct(p.p)}`;
  return { text: `${line.title}${who ? "" : ":"} ${said}`, detail: line.detail, leg, d: on?.d };
}

/** The play worth a line of its own at the top: the last one, while it is news. */
export function lastPlay(night: Night | null, now: number): Play | null {
  const p = night?.night[0];
  return p && now - p.at < 30 * 60 ? p : null;
}

export function clockAt(at: number): string {
  return new Date(at * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
}

/** "9:02 PM", with its day when that wasn't today. */
export function pricedAt(at: number, now: number): string {
  const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  return day(at) === day(now) ? clockAt(at) : `${dayName(day(at))}, ${clockAt(at)}`;
}

/** Cash out or hold, in one sentence. The owner decides, on Kalshi, by hand. */
export function holdWords(b: MyBet, now: BetNow): string | null {
  if (now.x === undefined) {
    return "Nobody has posted a price for this bet. Tap Sell in the Kalshi app to get one, then compare it with what it's worth.";
  }
  if (now.w === undefined) return null;
  const off = now.w - now.x, made = now.x - (b.risk ?? b.staked);
  const locks = money(made) === "$0.00" ? "breaks even" : `locks in ${money(made)} ${made > 0 ? "profit" : "loss"}`;
  if (money(off) === "$0.00") return `Kalshi's price is what it's worth. Selling now ${locks}.`;
  return off > 0 ? `Selling now gives up ${money(off)} of what it's worth, and ${locks}.`
    : `Kalshi's price is ${money(off)} more than what it's worth. Selling now ${locks}.`;
}

export const playMoney = (p: Play) => signedMoney(p.d);
export const photoOf = (leg: BetLeg, live: Record<string, GameLive>, norm: (s: string) => string) => {
  const k = legKey(leg);
  return leg.who && k ? live[k]?.players[norm(leg.who)]?.img : undefined;
};
