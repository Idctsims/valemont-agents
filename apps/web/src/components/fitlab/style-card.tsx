import Link from "next/link";

import { sizeCells } from "@/lib/fitlab/design";
import type { SizeProfile } from "@/lib/fitlab/profile";
import type { StyleReadiness } from "@/lib/fitlab/style";
import { STYLE_MIN_PIECES, STYLE_MIN_REFS, type StyleDna } from "@/lib/fitlab/style-types";

// Style DNA (Fit Lab 6.5, db/100; the redesign, Dec 1): your palette as a
// swatch card, your style in the display face, the shapes and pieces you come
// back to, and your sizes on a strip of tape measure. The worker rebuilds it
// 20 minutes after a change, at most 4 times a day.

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })
    .format(new Date(iso));

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function SizeTape({ profile, version }: { profile: SizeProfile; version: number }) {
  return (
    <section data-testid="size-tape" aria-label="Your sizes" className="tape-ticks mt-10 rounded-tile bg-tape px-5 pb-4 pt-6 text-on-tape">
      <span className="font-mono text-xs">Your sizes &middot; version {version} &middot; <Link href="/lookbook/profile" className="underline underline-offset-4">Edit</Link></span>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {sizeCells(profile).map((c) => (
          <div key={c.label} className="flex min-w-0 flex-col-reverse">
            <dt className="text-sm">{c.label}</dt>
            <dd className="font-mono text-xl font-medium">{c.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function StyleCard({ dna, ready }: { dna: StyleDna | null; ready: StyleReadiness }) {
  if (!dna) {
    const refs = Math.max(0, STYLE_MIN_REFS - ready.refs);
    const pieces = Math.max(0, STYLE_MIN_PIECES - ready.pieces);
    return (
      <section data-testid="style-card" data-state="waiting" className="rounded-inner border-2 border-dashed border-border p-6">
        <p className="font-display text-2xl text-text text-pretty">
          {ready.ready
            ? "Being written. It shows here within about 20 minutes."
            : `Add ${[refs && plural(refs, "more reference", "more references"), pieces && plural(pieces, "more Rack piece", "more Rack pieces")].filter(Boolean).join(" and ")} for your Style DNA.`}
        </p>
        <p className="mt-2 text-sm text-text-muted">
          A reference is a screenshot of a look you want to wear: tick &ldquo;These are looks I want to wear&rdquo; when you add it in{" "}
          <Link href="/lookbook/inspo" className="text-accent-ink underline underline-offset-4">Inspo</Link>.
        </p>
      </section>
    );
  }
  return (
    <section data-testid="style-card" data-state="ready" className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
      {dna.palette.length > 0 && (
        <ul data-testid="style-palette" aria-label="Your palette" className="grid grid-cols-2 gap-2.5 lg:col-span-5">
          {dna.palette.map((c, i) => (
            <li key={`${i}-${c.hex}`} className="overflow-hidden rounded-tile border border-border">
              <span aria-hidden className="bg-swatch block h-20" style={{ "--vm-swatch": c.hex } as React.CSSProperties} />
              <span className="flex items-baseline justify-between gap-2 bg-bg px-2.5 py-2 text-sm text-text">
                {c.name}<span className="font-mono text-xs text-text-muted">{c.hex}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className={dna.palette.length > 0 ? "lg:col-span-7" : "lg:col-span-12"}>
        <p data-testid="style-summary" className="font-display text-2xl text-text text-pretty lg:text-3xl">{dna.summary}</p>
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
          {([["Shapes you wear", dna.silhouettes], ["Pieces you come back to", dna.staples]] as const).map(([title, list]) => (
            list.length > 0 && (
              <div key={title}>
                <h2 className="font-mono text-xs text-text-muted">{title}</h2>
                <ul className="mt-2">
                  {list.map((x) => <li key={x} className="border-b border-border py-2 text-base text-text">{x}</li>)}
                </ul>
              </div>
            )
          ))}
        </div>
        <p className="mt-5 font-mono text-xs text-text-muted">
          Built from {plural(dna.sources.refs, "reference", "references")}, {plural(dna.sources.pieces, "piece", "pieces")} and{" "}
          {plural(dna.sources.fits, "fit", "fits")} &middot; {when(dna.at)}
          {ready.pendingUntil ? " · Updates tomorrow: 4 rebuilds today." : ""}
        </p>
      </div>
    </section>
  );
}
