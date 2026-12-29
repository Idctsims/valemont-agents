import Link from "next/link";

import type { ExtractionSummary } from "@/lib/fitlab/data";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { Closet } from "./closet";
import { PieceCut } from "./piece-cut";
import { money } from "./piece-image";

// The Lookbook's front page: the closet, looks to steal, and what you're
// still hunting for. Every other section is one tap from the top.

const SECTIONS = [
  ["rack", "The rack", "/lookbook/rack"], ["fits", "Fits", "/lookbook/fits"], ["inspo", "Inspo", "/lookbook/inspo"],
  ["things", "Spaces and gear", "/lookbook/things"], ["style", "Your style", "/lookbook/style"], ["profile", "Your sizes", "/lookbook/profile"],
] as const;

export function LookbookFront({ pieces, looks, day, title, wearing = null }: {
  pieces: BoardPiece[]; looks: ExtractionSummary[]; day: number; title: string; wearing?: number | null;
}) {
  const wants = pieces.filter((p) => p.status === "want");
  return (
    <div className="look">
      <section className="scene closet">
        <h1>The closet</h1>
        <nav aria-label="Lookbook" data-testid="lookbook-nav" className="closet-nav">
          {SECTIONS.map(([key, label, href]) => <Link key={key} href={href} data-testid={`lookbook-tab-${key}`}>{label}</Link>)}
        </nav>
        <Closet key={`${wearing}:${pieces.map((p) => p.id).join()}`} pieces={pieces} day={day} title={title} wearing={wearing} />
      </section>

      <section className="look-block" aria-labelledby="steal-h">
        <h2 id="steal-h">Steal the look</h2>
        <ul className="look-row">
          {looks.map((l, i) => (
            <li key={l.id}>
              <Link href={`/lookbook/inspo/${l.id}`} data-testid="steal-look" className={`steal hue-${i % 7}`}>
                {/* A signed, private, 10-minute link from our own bucket. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={l.imageUrl!} alt="" loading="lazy" />
                <b>{l.item_count === 1 ? "1 piece" : `${l.item_count} pieces`}</b>
              </Link>
            </li>
          ))}
          <li><Link href="/lookbook/inspo#upload-screenshots" className="steal steal-add"><span aria-hidden>+</span><b>Add a look</b></Link></li>
        </ul>
      </section>

      {wants.length > 0 && (
        <section className="look-block" aria-labelledby="hunt-h">
          <h2 id="hunt-h">Still hunting</h2>
          <ul className="look-row">
            {wants.map((p) => (
              <li key={p.id}>
                <Link href={`/lookbook/rack/${p.id}`} data-testid="hunt-piece" className="hunt">
                  <span><PieceCut piece={p} /></span>
                  <b>{p.title ?? p.category}</b>
                  {money(p.price, p.currency) ?? p.brand}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
