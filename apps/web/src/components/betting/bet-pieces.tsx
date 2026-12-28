"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { pollNight } from "@/app/(app)/betting/mybets/actions";
import { pollParlays } from "@/app/(app)/betting/parlays/actions";
import { Face, startText } from "@/components/betting/parlay-card";
import { requests } from "@/components/betting/parlays-view";
import { pct, type Night } from "@/lib/betting/live-bets";
import { legLine, standing, type BetDetail, type BetLeg } from "@/lib/betting/my-bets";
import { inferLeg, legGame, legKey, normName, type GameLive, type LegLive } from "@/lib/betting/parlays";

// What the My Bets list and a bet's own page share: a leg as a block, a leg as a
// row, and the live counts (the Parlays page's own poll: ESPN and Kalshi's public
// data through the server, never the account key).

const POLL_MS = 30_000;
export const plColour = (x: number) => (x < 0 ? "text-danger" : "text-hit");

/** The live counts and photos for these bets, and the time they are read against. Photos come once;
 *  counts every 30 s while a leg of an open bet is playing. */
export function useLive(bets: BetDetail[], asOf: string): { live: Record<string, GameLive>; now: number } {
  const [live, setLive] = useState<Record<string, GameLive>>({});
  const [now, setNow] = useState(() => Math.floor(Date.parse(asOf) / 1000));
  const games = useMemo(() => Object.assign({}, ...bets.map((b) => b.games)), [bets]);
  const ask = useMemo(() => requests(bets, games), [bets, games]);
  const refresh = useCallback(async () => {
    const r = await pollParlays(ask).catch(() => null);        // offline: what is on screen stays
    if (r?.ok) setLive((old) => ({ ...old, ...r.games }));
    setNow(Math.floor(Date.now() / 1000));
  }, [ask]);
  useEffect(() => {
    if (!ask.length) return;
    const first = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(first);
  }, [ask, refresh]);
  const playing = bets.some((b) => b.bet.st === "open" && b.legs.some((l) => l.res === undefined && l.start !== undefined && l.start <= now + 60));
  const waiting = bets.some((b) => b.bet.st === "open");
  useEffect(() => {
    if (!waiting) return;
    // A quiet minute while nothing is on still notices a game starting.
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (playing) void refresh(); else setNow(Math.floor(Date.now() / 1000));
    }, playing ? POLL_MS : 60_000);
    return () => clearInterval(timer);
  }, [playing, waiting, refresh]);
  return { live, now };
}

/** What the open bets are worth, read again every 30 s while games are on and every minute otherwise.
 *  When a bet opens or closes, the page itself is read again. */
export function useNight(first: Night | null, open: boolean, playing: boolean): Night | null {
  const router = useRouter();
  const [night, setNight] = useState(first);
  const known = useRef(first && Object.keys(first.bets).sort().join());
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const r = await pollNight().catch(() => null);            // offline: what is on screen stays
      if (!r?.ok || !r.night) return;
      setNight(r.night);
      const now = Object.keys(r.night.bets).sort().join();
      if (known.current !== null && known.current !== now) router.refresh();
      known.current = now;
    }, playing ? POLL_MS : 60_000);
    return () => clearInterval(timer);
  }, [open, playing, router]);
  return night;
}

export type Block = "hit" | "miss" | "rest" | number;
const SIZE = { sm: "h-2 w-33", md: "h-3", lg: "h-4" } as const;

/** One block per leg: how close a bet came, at a glance. A number is a leg part of the way there. */
export function LegBlocks({ blocks, size = "md", label }: { blocks: Block[]; size?: keyof typeof SIZE; label: string }) {
  return (
    <div role="img" aria-label={label} data-testid="leg-blocks" className={`flex ${SIZE[size]} ${blocks.length > 20 ? "gap-px" : "gap-0.5"}`}>
      {blocks.map((b, i) => (
        <span key={i} className={`h-full min-w-0 flex-1 overflow-hidden rounded-tag ${size === "lg" ? "" : "max-w-leg"} ${
          b === "hit" ? "bg-hit" : b === "miss" ? "bg-danger" : "bg-surface-3"}`}>
          {typeof b === "number" && <span className="block h-full bg-accent-ink w-share" style={{ "--vm-share": Math.min(1, b) } as React.CSSProperties} />}
        </span>
      ))}
    </div>
  );
}

/** Hit, then still open, then missed (red only where the miss lost the bet). */
export function doneBlocks(n: number, hit: number, missed: number, red: boolean): Block[] {
  return Array.from({ length: n }, (_, i) => (i < hit ? "hit" : i >= n - missed && red ? "miss" : "rest"));
}

export function openBlocks(s: ReturnType<typeof standing>): Block[] {
  const good = (x: LegLive) => x.state === "hit" || x.state === "cleared";
  const bad = (x: LegLive) => x.state === "miss" || x.state === "busted";
  return [
    ...s.over.filter(([, x]) => good(x)).map(() => "hit" as const),
    ...s.playing.map(([, x]) => (x.now !== undefined && x.target ? x.now / x.target : 0)),
    ...s.later.map(() => "rest" as const),
    ...s.over.filter(([, x]) => !good(x) && !bad(x)).map(() => "rest" as const),
    ...s.over.filter(([, x]) => bad(x)).map(() => "miss" as const),
  ];
}

function Disc({ hit }: { hit: boolean }) {
  return (
    <span role="img" aria-label={hit ? "hit" : "missed"}
          className={`inline-flex size-8 items-center justify-center rounded-pill font-semibold ${
            hit ? "bg-pick text-hit" : "border border-danger text-danger"}`}>{hit ? "✓" : "✕"}</span>
  );
}

/** A leg: face, what it needs, and where it stands. */
export function LegItem({ leg: raw, st, d, live, now, p, end }: {
  leg: BetLeg; st?: LegLive; d: BetDetail; live: Record<string, GameLive>; now: number;
  /** Its chance right now; what stands at the end of the row instead of its count. */
  p?: number; end?: React.ReactNode;
}) {
  const game = legGame(raw, d.games, live);
  const leg = inferLeg(raw, game) as BetLeg;
  const line = legLine(leg, game);
  const key = legKey(leg);
  const img = leg.who && key ? live[key]?.players[normName(leg.who)]?.img : undefined;
  const counting = st?.now !== undefined && st.target !== undefined && leg.res === undefined;
  const hit = leg.res === 1 || st?.state === "cleared", miss = leg.res === 0 || st?.state === "busted";
  const when = st?.state === "pre" && leg.start ? startText(leg.start, now) : undefined;
  return (
    <li data-testid="bet-leg" data-state={hit ? "hit" : miss ? "miss" : st?.state ?? "unknown"}
        className="grid grid-cols-leg items-center gap-3 border-t border-border py-2.5 first:border-t-0">
      <Face leg={leg} game={game} img={img} />
      <span className="min-w-0">
        <span className="block font-semibold leading-snug text-text">{line.title}</span>
        <span className="block text-sm leading-snug text-text-muted">
          {[line.detail, when, st?.note !== line.detail && !when && leg.res === undefined && st?.note].filter(Boolean).join(", ")}
        </span>
        {counting && (
          <span aria-hidden className="mt-1.5 block h-1.5 overflow-hidden rounded-pill bg-surface-3">
            <span className={`block h-full rounded-pill w-share ${hit ? "bg-hit" : miss ? "bg-danger" : "bg-accent-ink"}`}
                  style={{ "--vm-share": Math.min(1, st.now! / st.target!) } as React.CSSProperties} />
          </span>
        )}
      </span>
      <span className="shrink-0">
        {hit || miss ? <Disc hit={hit} /> : end ?? (counting ? (
          <span className="font-mono tabular-nums"><b className="text-xl font-semibold text-text">{st.now}</b>
            <span className="text-sm text-text-muted">/{st.target}</span>
            {p !== undefined && <span className="block text-right text-xs text-text-muted">{pct(p)}</span>}</span>
        ) : p !== undefined ? <span className="font-mono text-xl font-semibold tabular-nums text-text">{pct(p)}</span> : null)}
      </span>
    </li>
  );
}

// --------------------------------------------------------------------------- the line

export type LinePoint = { x: number; y: number };

/**
 * A line of money over time, drawn at its own width so the type never stretches. Steps where money
 * moves only at a close; the pointer (or a finger) reads any point through onRead.
 */
export function MoneyLine({ points, steps = false, dots = [], tag, left, right, zero, label, className, onRead }: {
  /** x from 0 to 1. */
  points: LinePoint[];
  steps?: boolean;
  dots?: { i: number; tone: "hit" | "miss" | "ink" }[];
  tag?: { i: number; text: string };
  left: string; right: string; zero?: string; label: string; className: string;
  onRead?: (i: number | null) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const read = (i: number | null) => { setAt(i); onRead?.(i); };
  const draw = () => {
    if (!box || points.length === 0) return null;
    const { w, h } = box, top = 28, bottom = h - 26;
    const ys = points.map((p) => p.y), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), span = hi - lo || 1;
    const X = (x: number) => 6 + x * (w - 12), Y = (y: number) => top + ((hi - y) / span) * (bottom - top);
    const path = steps
      ? `M0 ${Y(0)}${points.map((p) => `H${X(p.x).toFixed(1)}V${Y(p.y).toFixed(1)}`).join("")}H${w}`
      : `M${points.map((p) => `${X(p.x).toFixed(1)} ${Y(p.y).toFixed(1)}`).join("L")}`;
    const tone = { hit: "fill-hit", miss: "fill-danger", ink: "fill-text" } as const;
    const t = tag && points[tag.i];
    const cur = at === null ? undefined : points[at];
    return (
      <>
        <line x1={0} x2={w} y1={Y(0)} y2={Y(0)} className="stroke-border" />
        {zero && <text x={w} y={Y(0) - 6} textAnchor="end" className="fill-text-muted text-xs">{zero}</text>}
        <path d={path} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-accent-ink" />
        {dots.map((o) => points[o.i] && (
          <circle key={`${o.i}-${o.tone}`} cx={X(points[o.i].x)} cy={Y(points[o.i].y)} r={5} strokeWidth={2} className={`stroke-bg ${tone[o.tone]}`} />
        ))}
        {t && at === null && (
          <text x={Math.min(w, Math.max(0, X(t.x)))} y={Y(t.y) - 12} className="fill-text text-sm font-semibold"
                textAnchor={t.x > 0.7 ? "end" : t.x < 0.3 ? "start" : "middle"}>{tag!.text}</text>
        )}
        <text x={0} y={h - 4} className="fill-text-muted text-xs">{left}</text>
        <text x={w} y={h - 4} textAnchor="end" className="fill-text-muted text-xs">{right}</text>
        {cur && (
          <>
            <line x1={X(cur.x)} x2={X(cur.x)} y1={20} y2={h - 24} className="stroke-text-muted" />
            <circle cx={X(cur.x)} cy={Y(cur.y)} r={5} className="fill-text" />
          </>
        )}
      </>
    );
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left - 6) / Math.max(1, r.width - 12);
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(points[best].x - x)) best = i; });
    if (best !== at) read(best);
  };
  return (
    <svg ref={ref} role="img" aria-label={label} className={`block w-full touch-pan-y overflow-visible ${className}`}
         onPointerMove={onRead ? move : undefined} onPointerDown={onRead ? move : undefined}
         onPointerLeave={onRead ? () => read(null) : undefined} onPointerCancel={onRead ? () => read(null) : undefined}>
      {draw()}
    </svg>
  );
}
