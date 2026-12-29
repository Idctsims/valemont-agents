import Link from "next/link";

import { FINISHED_SHOWN, type Shelf, type ShelfTitle } from "@/lib/screening/types";
import { splitProviders } from "@/lib/tmdb/services";

import { PosterLink } from "./poster";

// Watchlist and Watched, two tabs (links, so the choice is in the URL) over a
// wall of posters. What's being watched has its own row above (Keep watching).

export type Wall = Exclude<Shelf, "watching">;
const TABS: readonly { shelf: Wall; label: string }[] = [{ shelf: "want", label: "Watchlist" }, { shelf: "finished", label: "Watched" }];

export function Shelves({ shelf, want, finished, finishedTotal }: {
  shelf: Wall; want: ShelfTitle[]; finished: ShelfTitle[]; finishedTotal: number;
}) {
  const rows = shelf === "want" ? want : finished;
  const count = { want: want.length, finished: finishedTotal };
  return (
    <section id="shelves" aria-label="Your shelves" data-testid="shelves" className="scroll-mt-6">
      <nav aria-label="Shelves" data-testid="shelf-tabs" className="scr-tabs">
        {TABS.map((t) => (
          <Link key={t.shelf} href={`/screening?shelf=${t.shelf}#shelves`} scroll={false} data-testid={`shelf-tab-${t.shelf}`}
                aria-current={t.shelf === shelf ? "page" : undefined}>
            {t.label} <em>{count[t.shelf]}</em>
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p data-testid={`shelf-grid-${shelf}-empty`} className="scr-none">
          {shelf === "want" ? "Nothing saved yet. Open a title and tap Watchlist." : "Nothing watched yet. Open a title and tap Watch."}
        </p>
      ) : (
        <ul data-testid={`shelf-grid-${shelf}`} className="scr-grid">
          {rows.map((r) => (
            <li key={r.titleId} data-testid="shelf-title" data-title-id={r.titleId}>
              <PosterLink kind={r.kind} tmdbId={r.tmdbId} name={r.name} posterPath={r.posterPath} tag={r.isTest ? "test" : null}
                          service={shelf === "want" ? splitProviders(r.providers).tonight[0]?.service : null} />
            </li>
          ))}
        </ul>
      )}
      {shelf === "finished" && finishedTotal > FINISHED_SHOWN && <p className="scr-none mt-3">The last {FINISHED_SHOWN} of {finishedTotal}</p>}
    </section>
  );
}
