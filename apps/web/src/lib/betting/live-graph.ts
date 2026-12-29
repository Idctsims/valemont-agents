import type { BetNow, Play } from "./live-bets";
import { money, type MyBet } from "./my-bets";

// The live graph (design-mocks/live-graph-mock.html): what the open bets have been
// worth through the night, all together or one at a time, and the plays that moved
// them. Pure. Every worth is the worker's (db/112's my_bet_line); this adds them up.

/** Epoch seconds, dollars. */
export type Point = { t: number; v: number };
/** Each bet's worth by ticker, [epoch, dollars] oldest first: a pair each time it moved. */
export type Lines = Record<string, [number, number][]>;
/** A bet in the graph. put: what it cost. died: when it could no longer win. */
export type GraphBet = { k: string; put: number; opened?: number; died?: number };
/** A play, with the dollars it moved what is drawn (absent when that can't be told apart). */
export type GraphPlay = Omit<Play, "d"> & { d?: number };
/** What tonight's page needs besides the open bets. from: 6 in the morning, Chicago. */
export type Tonight = { from: number; lines: Lines; lost: GraphBet[]; paid: number; plays: Play[] };

const HOUR = 3600;
const MINUTE = 60;
const chicago = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t * 1000).toLocaleString("en-US", { ...o, timeZone: "America/Chicago" });
const hourOf = (t: number) => Number(chicago(t, { hour: "2-digit", hourCycle: "h23" }));

export const secs = (iso: string | undefined) => (iso ? Math.floor(Date.parse(iso) / 1000) : undefined);

/** The night's start, as the database counts it: 6 AM Chicago, the day before until 6 comes round. */
export function nightFrom(now: number): number {
  const day = new Date((now - 6 * HOUR) * 1000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const t = Date.parse(`${day}T06:00:00-06:00`) / 1000;
  return hourOf(t) === 6 ? t : t - HOUR;
}

/** When a bet stopped being able to win: the miss it couldn't afford, else when Kalshi closed it. */
export function diedAt(legs: { m: string; side: string }[], allowed: number, plays: Pick<Play, "at" | "m" | "s" | "k">[], closed: number): number {
  const outs = plays.filter((p) => p.k === "out" && p.at <= closed && legs.some((l) => l.m === p.m && l.side === p.s)).map((p) => p.at).sort((a, b) => a - b);
  return outs[allowed] ?? closed;
}

/** The bets added up at every moment one of them moved. Before its first worth, a bet counts as what
 *  was put in if it was placed tonight, else as that first worth; once it has died, nothing. */
export function addUp(bets: GraphBet[], lines: Lines, from: number): Point[] {
  const steps: { t: number; i: number; v: number }[] = [];
  const held = bets.map((b, i) => {
    const own = lines[b.k] ?? [];
    for (const [t, v] of own) if (b.died === undefined || t < b.died) steps.push({ t, i, v });
    if (b.died !== undefined) steps.push({ t: b.died, i, v: 0 });
    return b.opened !== undefined && b.opened >= from ? b.put : own[0]?.[1] ?? b.put;
  });
  steps.sort((a, b) => a.t - b.t);
  const out: Point[] = [];
  steps.forEach((s, n) => {
    held[s.i] = s.v;
    // The worker writes every bet at once: one instant is one point.
    if (steps[n + 1]?.t !== s.t) out.push({ t: s.t, v: held.reduce((a, b) => a + b, 0) });
  });
  return out;
}

/** Newer worths onto the end of each line. */
export function grow(lines: Lines, bets: Record<string, Pick<BetNow, "at" | "w">>): Lines {
  let out = lines;
  for (const [k, b] of Object.entries(bets)) {
    const own = lines[k] ?? [], last = own[own.length - 1];
    if (b.w === undefined || (last && (last[1] === b.w || b.at <= last[0]))) continue;
    if (out === lines) out = { ...lines };
    out[k] = [...own, [b.at, b.w]];
  }
  return out;
}

/** The part worth drawing: from half an hour before the first game or play, up to now. A worth holds
 *  until it changes, so a quiet stretch is drawn flat. null: too little to draw. */
export function drawn(points: Point[], starts: (number | undefined)[], end: Point): Point[] | null {
  const all = [...points.filter((p) => p.t < end.t), end];
  if (all.length < 3) return null;
  const first = Math.min(...starts.filter((t): t is number => t !== undefined && t > all[0].t && t < end.t));
  const from = Number.isFinite(first) ? Math.max(all[0].t, first - HOUR / 2) : all[0].t;
  const at = all.findLastIndex((p) => p.t <= from);
  const kept = [{ t: from, v: all[at].v }, ...all.slice(at + 1)];
  const out: Point[] = [];
  for (const p of kept) {
    const last = out[out.length - 1];
    if (last && p.t - last.t > 3 * MINUTE && p.v !== last.v) out.push({ t: p.t - MINUTE, v: last.v });
    out.push(p);
  }
  return out;
}

/** The line's own height at a time. */
export function valueAt(points: Point[], t: number): number {
  const i = points.findIndex((p) => p.t >= t);
  if (i <= 0) return points[i === 0 ? 0 : points.length - 1].v;
  const a = points[i - 1], b = points[i];
  return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
}

/** The plays worth a face: the biggest moves first, none crowding another. x: a time's place in pixels. */
export function faces(plays: GraphPlay[], x: (t: number) => number, gap: number, most: number): GraphPlay[] {
  const big = [...plays].sort((a, b) => Math.abs(b.d ?? 0) - Math.abs(a.d ?? 0) || b.at - a.at);
  const top = Math.abs(big[0]?.d ?? 0), kept: GraphPlay[] = [];
  for (const p of big) {
    if (kept.length === most) break;
    if (Math.abs(p.d ?? 0) >= top * 0.08 && kept.every((k) => Math.abs(x(k.at) - x(p.at)) >= gap)) kept.push(p);
  }
  return kept.sort((a, b) => a.at - b.at);
}

/** The last play by a time. */
export function lastBy(plays: GraphPlay[], t: number): GraphPlay | undefined {
  return plays.reduce<GraphPlay | undefined>((a, p) => (p.at <= t && (!a || p.at >= a.at) ? p : a), undefined);
}

/** Round clock times along the bottom, at most five; days once the hours would crowd. */
export function ticks(from: number, to: number): { t: number; text: string }[] {
  const hours: { t: number; h: number }[] = [];
  for (let t = Math.ceil(from / HOUR) * HOUR; t <= to; t += HOUR) hours.push({ t, h: hourOf(t) });
  for (const step of [1, 2, 3, 4, 6, 12]) {
    const at = hours.filter((x) => x.h % step === 0);
    if (at.length <= 5) return at.map(({ t, h }) => ({ t, text: h === 0 ? chicago(t, { weekday: "short" }) : `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}` }));
  }
  const days = hours.filter((x) => x.h === 0), every = Math.ceil(days.length / 5);
  return days.filter((_, i) => i % every === 0).map(({ t }) => ({ t, text: chicago(t, { month: "short", day: "numeric" }) }));
}

/** "2.4 times what you put in". */
export function timesPut(v: number, put: number): string {
  const r = put > 0 ? v / put : 0;
  if (money(v) === money(put) || (r >= 1 && r < 1.05)) return "what you put in";
  if (r < 1) return "less than what you put in";
  return `${r < 9.95 ? r.toFixed(1).replace(/\.0$/, "") : Math.round(r).toLocaleString("en-US")} times what you put in`;
}

/** One bet's plays, each with what it did to this bet: the step its worth took at that instant, when
 *  one play alone made it. */
export function betPlays(raw: unknown, plays: Omit<Play, "d">[]): GraphPlay[] {
  const line = (Array.isArray(raw) ? raw : []).filter((x): x is [number, number] => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]));
  return plays.flatMap((p): GraphPlay[] => {
    const i = line.findLastIndex(([t]) => t === p.at);
    if (plays.some((o) => o !== p && o.at === p.at)) return [p];
    return i > 0 ? [{ ...p, d: line[i][1] - line[i - 1][1] }] : [p];
  });
}

/** What a bet cost, for the line to be measured against. */
export const putIn = (b: MyBet) => (b.st === "open" ? b.risk ?? b.staked : b.staked);
