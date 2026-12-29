"use client";

import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import Link from "next/link";
import { useRef, useState } from "react";

import { cap } from "@/lib/fitlab/board";
import type { Verdict } from "@/lib/fitlab/colour";
import type { BoardPiece, FitSummary } from "@/lib/fitlab/fits";

import { Bed, FitTable } from "./fit-table";
import { money } from "./piece-image";

// Your fits on the bed (the approved mock, owner, Dec 29): one at a time, the
// arrows or a swipe for the next, the rest as small beds along the bottom.

const SAID: Record<Verdict, string> = { works: "Works", close: "Close", clashes: "Clashes" };

export function FitsBed({ fits, pieces, verdicts }: { fits: FitSummary[]; pieces: BoardPiece[]; verdicts: Record<number, Verdict> }) {
  const [at, setAt] = useState(0);
  const down = useRef<number | null>(null);
  const strip = useRef<HTMLUListElement>(null);
  const i = Math.min(at, fits.length - 1);
  const f = fits[i];
  const tags = [...f.occasion, ...f.season.filter((s) => s !== "any")].map(cap).join(", ");
  const verdict = verdicts[f.id];

  function go(n: number) {
    const next = (n + fits.length) % fits.length;
    setAt(next);
    strip.current?.children[next]?.scrollIntoView({ block: "nearest", inline: "center" });
  }

  return (
    <div className="fits-one">
      <Link href={`/lookbook/fits/${f.id}`} aria-label={`Open ${f.name}`} className="block touch-pan-y" draggable={false}
            onPointerDown={(e) => (down.current = e.clientX)}
            onClick={(e) => { if (down.current !== null && Math.abs(e.clientX - down.current) > 24) e.preventDefault(); }}
            onPointerUp={(e) => {
              const d = down.current === null ? 0 : e.clientX - down.current;
              if (fits.length > 1 && Math.abs(d) > 48) go(i + (d < 0 ? 1 : -1));
            }}>
        <Bed><FitTable key={f.id} layout={f.latest.layout} pieces={pieces} background={f.latest.background} /></Bed>
      </Link>
      <div className="fits-name">
        {fits.length > 1 && <button type="button" aria-label="The fit before" onClick={() => go(i - 1)} className="look-round"><CaretLeft aria-hidden size={20} /></button>}
        <div className="min-w-0 flex-1" aria-live="polite">
          <h2>{f.name}</h2>
          <p>{[tags, money(f.latest.total, f.latest.currency)].filter(Boolean).join(", ") || (f.latest.version > 1 ? `Version ${f.latest.version}` : "")}</p>
        </div>
        {fits.length > 1 && <button type="button" aria-label="The next fit" onClick={() => go(i + 1)} className="look-round"><CaretRight aria-hidden size={20} /></button>}
      </div>
      {verdict && <p className="mt-1 text-center"><b data-testid="fit-verdict" className={`fit-said fit-${verdict}`}>{SAID[verdict]}</b></p>}
      <p className="mt-4 text-center"><Link href={`/lookbook/fits/${f.id}`} data-testid="fit-open" className="look-go">Open this one</Link></p>
      <ul ref={strip} data-testid="fits-grid" className="fits-strip">
        {fits.map((x, k) => (
          <li key={x.id}>
            <button type="button" data-testid="fit-card" aria-label={x.name} aria-current={k === i ? "true" : undefined} onClick={() => go(k)}>
              <FitTable layout={x.latest.layout} pieces={pieces} background={x.latest.background} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
