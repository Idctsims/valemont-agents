import Link from "next/link";

import type { StyleReadiness } from "@/lib/fitlab/style";
import { STYLE_MIN_PIECES, STYLE_MIN_REFS, type StyleDna } from "@/lib/fitlab/style-types";

// The Rack's Style DNA strip (the redesign): an indigo band with the first
// sentence of your style and your palette as fabric chips; it opens Style DNA.

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function StyleStrip({ dna, ready }: { dna: StyleDna | null; ready: StyleReadiness }) {
  const refs = Math.max(0, STYLE_MIN_REFS - ready.refs);
  const pieces = Math.max(0, STYLE_MIN_PIECES - ready.pieces);
  const line = dna
    ? dna.summary.split(/(?<=\.)\s/)[0]
    : ready.ready ? "Being written. It shows here within about 20 minutes."
    : `Add ${[refs && plural(refs, "more reference", "more references"), pieces && plural(pieces, "more piece", "more pieces")].filter(Boolean).join(" and ")} and it writes itself.`;
  return (
    <Link href="/lookbook/style" data-testid="style-strip" data-state={dna ? "ready" : "waiting"}
          className="mb-6 grid grid-cols-1 items-center gap-4 rounded-inner bg-accent p-5 text-on-accent sm:grid-cols-band">
      <span className="min-w-0">
        <span className="font-mono text-xs opacity-80">Your Style DNA</span>
        <span className="mt-1 block font-display text-xl text-pretty">{line}</span>
      </span>
      {dna && dna.palette.length > 0 && (
        <span className="flex pl-2 max-sm:order-first" aria-label="Your palette">
          {dna.palette.slice(0, 7).map((c) => (
            <span key={`${c.name}-${c.hex}`} title={c.name} aria-hidden
                  className="bg-swatch -ml-2 h-11 w-8 rounded-tag border-2 border-accent"
                  style={{ "--vm-swatch": c.hex } as React.CSSProperties} />
          ))}
        </span>
      )}
    </Link>
  );
}
