"use client";

import { useState } from "react";

// Small pieces shared by the Board, Props, Parlays, Record and the slip (the
// approved mock, owner, Dec 29). Look: styles/pages/betting.css.

/** A photo or logo in a ring of its team's colour; `words` (initials) under it, and when it won't load. */
export function BtFace({ img, logo = false, c, words }: { img?: string; logo?: boolean; c?: string; words: string }) {
  const [bad, setBad] = useState<string>();
  const show = img && img !== bad;
  return (
    <span aria-hidden className="bt-face" data-logo={show && logo ? "" : undefined} style={c ? ({ "--c": c } as React.CSSProperties) : undefined}>
      {!show && words}
      {/* eslint-disable-next-line @next/next/no-img-element -- ESPN's CDN, sized in CSS */}
      {show && <img src={img} alt="" loading="lazy" onError={() => setBad(img)} />}
    </span>
  );
}

/** Two to four big buttons side by side, one of them on; a small line under each. */
export function Seg<T extends string>({ label, options, value, name, sub, testid, onChange }: {
  label: string; options: readonly T[]; value: T | null; name: (o: T) => string;
  sub?: (o: T) => React.ReactNode; testid: string; onChange: (o: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="bt-seg">
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={o === value} data-testid={`${testid}-${o}`} onClick={() => onChange(o)}>
          <b>{name(o)}</b>
          {sub && <small>{sub(o)}</small>}
        </button>
      ))}
    </div>
  );
}

export const STAKES = [5, 10, 25, 50] as const;

export function Stakes({ value, onPick }: { value: number; onPick: (v: number) => void }) {
  return (
    <div role="group" aria-label="Stake" className="bt-stakes">
      {STAKES.map((v) => (
        <button key={v} type="button" aria-pressed={v === value} data-testid={`stake-${v}`} onClick={() => onPick(v)}>${v}</button>
      ))}
    </div>
  );
}
