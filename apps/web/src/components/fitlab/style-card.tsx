import Link from "next/link";

import type { StyleReadiness } from "@/lib/fitlab/style";
import { STYLE_MIN_PIECES, STYLE_MIN_REFS, type StyleDna } from "@/lib/fitlab/style-types";

// Style DNA (Fit Lab 6.5, db/100): a short summary of the owner's style, his
// palette, the shapes and staples he returns to, and what it was built from.
// The worker rebuilds it 20 minutes after a change, at most 4 times a day.

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function StyleCard({ dna, ready, compact = false }: { dna: StyleDna | null; ready: StyleReadiness; compact?: boolean }) {
  if (!dna) {
    const refs = Math.max(0, STYLE_MIN_REFS - ready.refs);
    const pieces = Math.max(0, STYLE_MIN_PIECES - ready.pieces);
    return (
      <section data-testid="style-card" data-state="waiting" className="mb-8 rounded-card border border-dashed border-border p-5 sm:p-6">
        <h2 className="font-display text-2xl text-text">Style DNA</h2>
        <p className="mt-1 text-sm text-text-muted">
          {ready.ready
            ? "Being written. It shows here within about 20 minutes."
            : `Add ${[refs && plural(refs, "more reference", "more references"), pieces && plural(pieces, "more Rack piece", "more Rack pieces")].filter(Boolean).join(" and ")} for your Style DNA.`}
          {" "}A reference is a screenshot of a look you want to wear: tick &ldquo;These are style references&rdquo; when you add it in{" "}
          <Link href="/lookbook/inspo" className="text-accent underline underline-offset-4">Inspo</Link>.
        </p>
      </section>
    );
  }
  return (
    <section data-testid="style-card" data-state="ready" className="mb-8 rounded-card border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl text-text">Style DNA</h2>
        {compact && <Link href="/lookbook/style" className="text-sm text-accent underline underline-offset-4">All of it</Link>}
      </div>
      <p data-testid="style-summary" className="mt-2 text-base text-text">{dna.summary}</p>
      {dna.palette.length > 0 && (
        <ul data-testid="style-palette" className="mt-4 flex flex-wrap gap-3" aria-label="Your palette">
          {dna.palette.map((c) => (
            <li key={c.name} className="flex items-center gap-2 text-sm text-text">
              <span aria-hidden className="bg-swatch size-6 rounded-pill border border-border"
                    style={{ "--vm-swatch": c.hex } as React.CSSProperties} />
              {c.name}
            </li>
          ))}
        </ul>
      )}
      {!compact && (
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          {[["Shapes you wear", dna.silhouettes], ["Pieces you come back to", dna.staples]].map(([title, list]) => (
            (list as string[]).length > 0 && (
              <div key={title as string}>
                <h3 className="label-mono text-text-muted">{title as string}</h3>
                <ul className="mt-2 flex flex-col gap-1 text-sm text-text">
                  {(list as string[]).map((x) => <li key={x}>{x}</li>)}
                </ul>
              </div>
            )
          ))}
        </div>
      )}
      <p className="mt-4 font-mono text-xs text-text-muted">
        Built from {plural(dna.sources.refs, "reference", "references")}, {plural(dna.sources.pieces, "piece", "pieces")},{" "}
        {plural(dna.sources.fits, "fit", "fits")}, {when(dna.at)}.
        {ready.pendingUntil ? " Updates tomorrow: 4 rebuilds today." : ""}
      </p>
    </section>
  );
}
