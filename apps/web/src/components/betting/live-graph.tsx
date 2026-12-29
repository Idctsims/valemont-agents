"use client";

import { useEffect, useId, useRef, useState } from "react";

import { LegFace } from "@/components/betting/leg-face";
import { plColour } from "@/components/betting/bet-pieces";
import { photoOf, playWords, pricedAt, type BetNow } from "@/lib/betting/live-bets";
import { faces, grow, ticks, valueAt, type GraphPlay, type Lines, type Point } from "@/lib/betting/live-graph";
import { money, signedMoney, type BetDetail, type BetLeg } from "@/lib/betting/my-bets";
import { legGame, normName, type GameLive } from "@/lib/betting/parlays";

// The live graph (design-mocks/live-graph-mock.html): worth over the night against
// what was put in, green above it and red below, with a face at each of the biggest
// moves. A finger, the mouse or the arrow keys go back through it.

export type Legs = { d: BetDetail; leg: BetLeg }[];

const bad = (p: GraphPlay) => (p.d !== undefined ? p.d < 0 : p.k === "out" || p.k === "down");

/** The lines as read, with each newer worth put on the end. */
export function useLines(first: Lines, bets: Record<string, Pick<BetNow, "at" | "w">> | undefined): Lines {
  const [from, setFrom] = useState(first), [seen, setSeen] = useState(bets), [lines, setLines] = useState(() => (bets ? grow(first, bets) : first));
  if (from !== first || seen !== bets) {
    setFrom(first);
    setSeen(bets);
    setLines(grow(from !== first ? first : lines, bets ?? {}));
  }
  return lines;
}

function PlayFace({ play, legs, live }: { play: GraphPlay; legs: Legs; live: Record<string, GameLive> }) {
  const said = playWords(play, legs);
  return <LegFace leg={said.leg} game={said.d && legGame(said.leg, said.d.games, live)} img={photoOf(said.leg, live, normName)} tone={bad(play) ? "miss" : "hit"} badge={false} colour />;
}

export function LiveGraph({ points, put, plays, legs, live, running, label, at, onAt }: {
  points: Point[]; put: number; plays: GraphPlay[]; legs: Legs; live: Record<string, GameLive>;
  /** The end is now, and still moving. */
  running: boolean;
  label: string;
  at: number | null; onAt: (t: number | null) => void;
}) {
  const id = useId(), box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const end = points[points.length - 1], from = points[0].t, span = Math.max(1, end.t - from);
  const tag = money(end.v), tagW = tag.length * 7.6 + 14, left = 16, right = tagW + 16;
  const clamp = (t: number) => Math.min(end.t, Math.max(from, t));
  const read = at === null ? null : clamp(at);
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const per = span / Math.max(1, r.width - left - right), t = clamp(from + (e.clientX - r.left - left) * per);
    // On a play, or a few pixels off it, it reads that play.
    const on = plays.filter((p) => p.at >= from && p.at <= end.t && Math.abs(p.at - t) <= 6 * per)
      .sort((a, b) => Math.abs(b.d ?? 0) - Math.abs(a.d ?? 0))[0];
    onAt(on ? on.at : t);
  };
  const key = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    onAt(clamp((read ?? end.t) + (by * span) / 80));
  };
  const draw = () => {
    if (!size) return null;
    const { w, h } = size, top = 58, bottom = h - 30;
    const hi = Math.max(put * 2, ...points.map((p) => p.v)) * 1.04 || 1;
    const X = (t: number) => left + ((t - from) / span) * (w - left - right), Y = (v: number) => bottom - (v / hi) * (bottom - top);
    const z = Y(put), lx = X(end.t), ly = Y(end.v), tone = end.v >= put ? "hit" : "danger";
    const path = `M${points.map((p) => `${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`).join("L")}`, wash = `${path}L${lx} ${z}L${X(from)} ${z}Z`;
    const marks = faces(plays.filter((p) => p.at >= from && p.at <= end.t), X, 34, w < 600 ? 7 : 12).map((p) => {
      const x = X(p.at), y = Y(valueAt(points, p.at));
      const over = Math.min(y, ...points.filter((q) => Math.abs(X(q.t) - x) < 20).map((q) => Y(q.v)));
      return { p, x, y, cy: Math.max(21, over - 30) };
    });
    const fill = tone === "hit" ? "fill-hit" : "fill-danger";
    return (
      <>
        <svg aria-hidden className="absolute inset-0 size-full">
          <defs>
            <clipPath id={`${id}a`}><rect width={w} height={Math.max(0, z + 1.5)} /></clipPath>
            <clipPath id={`${id}b`}><rect y={z + 1.5} width={w} height={h} /></clipPath>
            <linearGradient id={`${id}g`} x1="0" x2="0" y1={top} y2={z} gradientUnits="userSpaceOnUse">
              <stop style={{ stopColor: "var(--vm-hit)" }} stopOpacity={0.3} /><stop offset="1" style={{ stopColor: "var(--vm-hit)" }} stopOpacity={0.04} />
            </linearGradient>
          </defs>
          {ticks(from, end.t).map((k) => (
            <g key={k.t}>
              <line x1={X(k.t)} x2={X(k.t)} y1={bottom} y2={bottom + 5} className="stroke-border" />
              <text x={X(k.t)} y={h - 7} textAnchor={X(k.t) < 30 ? "start" : "middle"} className="fill-text-muted text-xs">{k.text}</text>
            </g>
          ))}
          <line x1={0} x2={w} y1={bottom} y2={bottom} className="stroke-border" />
          <path d={wash} fill={`url(#${id}g)`} clipPath={`url(#${id}a)`} />
          <path d={wash} fillOpacity={0.16} clipPath={`url(#${id}b)`} className="fill-danger" />
          <line x1={0} x2={w} y1={z} y2={z} strokeDasharray="3 4" className="stroke-text-muted" />
          <g fill="none" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" opacity={read === null ? 1 : 0.45}>
            <path d={path} clipPath={`url(#${id}a)`} className="stroke-hit" /><path d={path} clipPath={`url(#${id}b)`} className="stroke-danger" />
          </g>
          {marks.map(({ p, x, y, cy }) => (
            <g key={p.id}>
              <line x1={x} x2={x} y1={cy + 16} y2={y} className="stroke-text-muted" />
              <circle cx={x} cy={y} r={4} className={bad(p) ? "fill-danger" : "fill-hit"} />
            </g>
          ))}
          <text x={w - 6} y={Math.abs(ly - z) < 24 ? (ly < z ? z + 16 : z - 7) : z - 7} textAnchor="end" strokeWidth={4} style={{ paintOrder: "stroke" }}
                className="fill-text stroke-bg text-xs">Put in {money(put)}</text>
          {read === null ? (
            <>
              {running && <circle cx={lx} cy={ly} r={5} className={`animate-ripple ${fill}`} />}
              <circle cx={lx} cy={ly} r={5.5} strokeWidth={2} className={`stroke-bg ${fill}`} />
              <rect x={lx + 10} y={ly - 13} width={tagW} height={26} rx={6} className={fill} />
              <text x={lx + 10 + tagW / 2} y={ly + 4.5} textAnchor="middle" className="fill-bg text-tab font-semibold">{tag}</text>
            </>
          ) : (
            <>
              <line x1={X(read)} x2={X(read)} y1={8} y2={bottom} className="stroke-text" />
              <circle cx={X(read)} cy={Y(valueAt(points, read))} r={6} strokeWidth={2} className="fill-text stroke-bg" />
            </>
          )}
        </svg>
        {marks.map(({ p, x, cy }) => (
          <span key={p.id} data-testid="graph-face" className="pointer-events-none absolute w-8.5 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-bg" style={{ left: x, top: cy }}>
            <PlayFace play={p} legs={legs} live={live} />
          </span>
        ))}
      </>
    );
  };
  return (
    <div ref={box} role="slider" tabIndex={0} data-testid="live-graph" aria-label={label} aria-valuemin={from} aria-valuemax={end.t} aria-valuenow={Math.round(read ?? end.t)}
         aria-valuetext={`${pricedAt(read ?? end.t, end.t)}, ${money(valueAt(points, read ?? end.t))}`}
         className="relative -mx-4 h-graph cursor-crosshair touch-pan-y select-none lg:mx-0"
         onPointerMove={move} onPointerDown={move} onPointerLeave={() => onAt(null)} onPointerCancel={() => onAt(null)} onKeyDown={key} onBlur={() => onAt(null)}>
      {draw()}
    </div>
  );
}

/** The last thing that moved them: who, when, and by how much. */
export function Told({ play, now, legs, live, none, testid }: {
  play: GraphPlay | undefined; now: number; legs: Legs; live: Record<string, GameLive>; none: string; testid: string;
}) {
  return (
    <div data-testid={testid} className="mt-2 flex min-h-15 items-center gap-3 rounded-inner bg-pick px-3.5 py-2 text-text">
      {play ? (
        <>
          <span className="w-10 shrink-0"><PlayFace play={play} legs={legs} live={live} /></span>
          <span className="min-w-0 flex-1 leading-snug"><b className="font-semibold">{playWords(play, legs).text}</b>
            <span className="block text-sm text-text-muted">{pricedAt(play.at, now)}</span></span>
          {play.d !== undefined && <b className={`shrink-0 font-mono text-lg font-semibold tabular-nums ${plColour(play.d)}`}>{signedMoney(play.d)}</b>}
        </>
      ) : <p>{none}</p>}
    </div>
  );
}
