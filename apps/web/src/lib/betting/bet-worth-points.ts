import type { MyBet } from "./my-bets";

// The pure half of bet-worth.ts: which candles to ask for, and what they say.

/** Epoch seconds, dollars. */
export type WorthPoint = { t: number; v: number };

/** Fewer different prices than this is a handful of trades, not a story. */
const MIN_PRICES = 8;
const MAX_POINTS = 240;
const MINUTE_SPAN_S = 2 * 86_400;

const secs = (iso: string | undefined) => (iso ? Math.floor(Date.parse(iso) / 1000) : NaN);

export function worthReads(b: MyBet, now: number): { paths: string[] } | null {
  const start = secs(b.o), end = b.st === "open" ? now : secs(b.c);
  if (!(end > start)) return null;
  const k = encodeURIComponent(b.k), series = encodeURIComponent(b.k.split("-")[0]);
  const q = `start_ts=${start}&end_ts=${end}&period_interval=${end - start <= MINUTE_SPAN_S ? 1 : 60}`;
  return { paths: [`/series/${series}/markets/${k}/candlesticks?${q}`, `/historical/markets/${k}/candlesticks?${q}`] };
}

export function worthPoints(b: MyBet, candles: unknown[], now: number): WorthPoint[] | null {
  const start = secs(b.o), end = b.st === "open" ? now : secs(b.c);
  const pts: WorthPoint[] = [];
  const prices = new Set<number>();
  for (const c of candles as { end_period_ts?: unknown; price?: { close_dollars?: unknown; close?: unknown } }[]) {
    const raw = c?.price?.close_dollars ?? c?.price?.close;       // null: nothing traded in that stretch
    const yes = typeof raw === "string" && raw !== "" ? Number(raw) : NaN;
    const t = Number(c?.end_period_ts);
    if (!Number.isFinite(yes) || yes < 0 || yes > 1 || !(t > start) || t > end + 3600) continue;
    const px = b.s === "no" ? 1 - yes : yes;
    prices.add(Math.round(px * 10_000));
    pts.push({ t: Math.min(t, end), v: px * b.n });
  }
  if (prices.size < MIN_PRICES) return null;
  pts.sort((x, y) => x.t - y.t);
  const step = Math.ceil(pts.length / MAX_POINTS);
  const best = pts.reduce((a, p) => (p.v > a.v ? p : a));
  const kept = pts.filter((p, i) => i % step === 0 || i === pts.length - 1 || p === best);
  if (b.px != null) kept.unshift({ t: start, v: b.px * b.n });
  // It ends on what the bet came to, not on the last trade.
  if (b.st !== "open") kept.push({ t: end, v: b.back });
  return kept;
}

/** Watched from soon after it was placed, or Kalshi's own trades tell more of the story. */
const WATCHED_FROM_S = 2 * 3600;

/** The worker's own points ([[epoch, worth], ...], oldest first), from what was paid to what came back. */
export function trackedPoints(b: MyBet, raw: unknown, now: number): WorthPoint[] | null {
  const pts = (Array.isArray(raw) ? raw : []).flatMap((x) =>
    Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) ? [{ t: x[0] as number, v: x[1] as number }] : []);
  const start = secs(b.o), end = b.st === "open" ? now : secs(b.c);
  if (pts.length < 3 || !(pts[0].t - start < WATCHED_FROM_S)) return null;
  const step = Math.ceil(pts.length / MAX_POINTS);
  const best = pts.reduce((a, p) => (p.v > a.v ? p : a));
  const kept = pts.filter((p, i) => p.t < end && (i % step === 0 || i === pts.length - 1 || p === best));
  if (b.px != null && start < pts[0].t) kept.unshift({ t: start, v: b.px * b.n });
  // It holds its last worth until now; a finished bet ends on what it came to.
  kept.push({ t: end, v: b.st === "open" ? pts[pts.length - 1].v : b.back });
  return kept;
}
