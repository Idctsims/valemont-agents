import Link from "next/link";

import { safeHex } from "@/lib/fitlab/design";
import type { StyleReadiness, Uniform } from "@/lib/fitlab/style";
import { STYLE_MIN_PIECES, STYLE_MIN_REFS, type StyleDna } from "@/lib/fitlab/style-types";
import { PART_LABEL, heading, isLight, lineHex, uniformLines } from "@/lib/fitlab/uniform";

import { AskWagsFit } from "./ask-wags";
import { PaletteBar } from "./palette-bar";
import { PieceArt } from "./piece-art";

// Your style as a uniform (Fit Lab 6.5, db/100; the approved mock, owner,
// Dec 29): what you wear most, head to toe, in photos from the looks you
// marked; your colors; and where you're heading. The worker rewrites Style DNA
// about 20 minutes after a change, at most 4 times a day.

const when = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(new Date(iso));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Waiting({ ready }: { ready: StyleReadiness }) {
  const refs = Math.max(0, STYLE_MIN_REFS - ready.refs);
  const pieces = Math.max(0, STYLE_MIN_PIECES - ready.pieces);
  const need = [refs && plural(refs, "more look you like", "more looks you like"), pieces && plural(pieces, "more piece", "more pieces")].filter(Boolean).join(" and ");
  return (
    <section data-testid="style-card" data-state="waiting" className="cat-empty">
      <h2>{ready.ready ? "Almost there." : "Not enough to go on yet."}</h2>
      <p>{ready.ready ? "Your style is being written now. It shows here in about 20 minutes." : `Add ${need} and this fills in.`}</p>
      {!ready.ready && (
        <div className="look-acts">
          {refs > 0 && <Link href="/lookbook/inspo#upload-screenshots" className="cat-go">Add a look</Link>}
          {pieces > 0 && <Link href="/lookbook/rack?adding=1#link-form" className={refs > 0 ? "cat-soft" : "cat-go"}>Add a piece</Link>}
        </div>
      )}
    </section>
  );
}

export function StyleView({ dna, ready, uniform }: { dna: StyleDna | null; ready: StyleReadiness; uniform: Uniform }) {
  const lines = dna ? uniformLines(dna.staples) : [];
  const n = dna?.sources;
  const from = n ? [n.refs && plural(n.refs, "look you like", "looks you like"), n.pieces && `${plural(n.pieces, "piece", "pieces")} on your rack`,
    n.fits && plural(n.fits, "fit", "fits")].filter(Boolean) : [];
  const next = dna ? heading(dna.summary) : null;
  return (
    <div className="catalog">
      <h1>Your uniform</h1>
      <p className="cat-lead">What you wear most, head to toe.</p>
      {!dna ? <Waiting ready={ready} /> : (
        <div data-testid="style-card" data-state="ready">
          {lines.length > 0 && (
            <ul className="uni" style={{ "--parts": lines.length } as React.CSSProperties}>
              {lines.map(({ part, line }, i) => {
                const image = uniform.photos[part];
                const hex = safeHex(lineHex(line, dna.palette, i) ?? "");
                return (
                  <li key={part} data-part={part} data-photo={!!image} data-light={!image && (!hex || isLight(hex))} className="bg-swatch" style={{ "--vm-swatch": hex ?? "var(--cat-other)" } as React.CSSProperties}>
                    {image && <PieceArt piece={{ id: i, title: "", category: "", slot: "", status: "", color: null, brand: null, price: null, currency: null, image, cutoutUrl: null }} cutout={false} />}
                    <span><small>{PART_LABEL[part]}</small><b>{line}</b></span>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="uni-more">
            {uniform.finish && <section><h2>Finished with</h2><p>{uniform.finish}</p></section>}
            {dna.palette.length > 0 && <section><h2>In these colors</h2><PaletteBar palette={dna.palette} /></section>}
          </div>
          {next && (
            <section className="uni-next">
              <p>Where you&apos;re heading</p>
              <h2>{next.replaceAll("-", "\u2011")}</h2>
              <a href={`https://www.google.com/search?udm=28&q=${encodeURIComponent(next)}`} target="_blank" rel="noopener noreferrer">Shop for them</a>
            </section>
          )}
          <details className="uni-full">
            <summary>Read the full version</summary>
            <p data-testid="style-summary">{dna.summary}</p>
            {dna.silhouettes.length > 0 && (
              <>
                <h2>How you like it cut</h2>
                <ul>{dna.silhouettes.map((x) => <li key={x}>{x}</li>)}</ul>
              </>
            )}
          </details>
          <footer className="uni-foot">
            <p>
              Built from {from.length > 1 ? `${from.slice(0, -1).join(", ")} and ${from.at(-1)}` : from[0] ?? "what you've saved"}. Updated {when(dna.at)}.
              {ready.pendingUntil && " The next update is tomorrow."}
            </p>
            <AskWagsFit label="Style DNA" say="Ask Wags about it" className="cat-soft" />
          </footer>
        </div>
      )}
    </div>
  );
}
