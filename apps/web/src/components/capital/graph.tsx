"use client";

import { useRef, useState } from "react";

import type { Point } from "@/lib/capital/types";

// The balance as one line, one point a day (the worker saves each day's
// close; today is live). Slide along it, or use the arrow keys, for any day.

const W = 1000;
const H = 300;

export function Graph({ points, at, onAt, label }: { points: Point[]; at: number | null; onAt: (i: number | null) => void; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const last = points.length - 1;
  const x = (i: number) => (last ? (i / last) * W : W);
  // A balance that never moved is a level line, halfway up.
  const y = (v: number) => (hi === lo ? H / 2 : 12 + (1 - (v - lo) / (hi - lo)) * (H - 40));
  const path = (last ? points : [points[0], points[0]]).map((p, i) => `${i ? "L" : "M"}${(last ? x(i) : i * W).toFixed(1)} ${y(p.value).toFixed(1)}`).join("");
  const i = at ?? last;

  function slide(clientX: number) {
    const r = box.current!.getBoundingClientRect();
    onAt(Math.max(0, Math.min(last, Math.round(((clientX - r.left) / r.width) * last))));
  }
  const end = () => { setHeld(false); onAt(null); };

  return (
    <div
      ref={box}
      data-testid="capital-graph"
      className="cap-graph"
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={i}
      aria-valuetext={`${points[i].date}: $${(points[i].value / 100).toFixed(2)}`}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setHeld(true); slide(e.clientX); }}
      onPointerMove={(e) => (held || e.pointerType === "mouse") && slide(e.clientX)}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={end}
      onBlur={() => onAt(null)}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        onAt(Math.max(0, Math.min(last, i + step)));
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id="cap-wash" x1="0" y1="0" x2="0" y2="1"><stop className="a" offset="0" /><stop className="b" offset="1" /></linearGradient>
        </defs>
        <path d={`${path}L${W} ${H}L0 ${H}Z`} fill="url(#cap-wash)" />
        <path d={`M0 ${y(points[0].value)}L${W} ${y(points[0].value)}`} className="base" />
        <path d={path} className="line" />
      </svg>
      {at !== null && <span aria-hidden className="cap-rule" style={{ left: `${x(i) / 10}%` }} />}
      <span aria-hidden className="cap-dot" style={{ left: `${x(i) / 10}%`, top: `${(y(points[i].value) / H) * 100}%` }} />
    </div>
  );
}

/** One account's own small line, in its row. */
export function Spark({ points }: { points: Point[] }) {
  if (points.length < 2) return <span />;
  const v = points.map((p) => p.value);
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const d = points.map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * 80).toFixed(1)} ${hi === lo ? 14 : (26 - ((p.value - lo) / (hi - lo)) * 24).toFixed(1)}`).join("");
  return <svg aria-hidden viewBox="0 0 80 28" className="cap-spark"><path d={d} /></svg>;
}
