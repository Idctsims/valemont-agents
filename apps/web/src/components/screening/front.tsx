import Image from "next/image";
import Link from "next/link";

import { TmdbAttribution } from "@/components/screening/attribution";
import type { UpcomingRow } from "@/lib/screening/data";
import type { ShelfTitle } from "@/lib/screening/types";
import type { TrailerCard } from "@/lib/screening/trailers";
import { shortDate } from "@/lib/screening/types";
import { splitProviders, tmdbImage } from "@/lib/tmdb/services";

import { BigScreen, type Pick } from "./big-screen";
import { Moods } from "./moods";
import { PosterLink, ServiceLogo } from "./poster";
import { SeenBanner } from "./seen-banner";
import { Shelves, type Wall } from "./shelves";
import { TrailerReel } from "./trailer-reel";

export type Keeping = ShelfTitle & { backdropPath: string | null; seasons: number | null };
export type PosterRow = { titleId: number; tmdbId: number; kind: "movie" | "tv"; name: string; posterPath: string | null; service: string | null; isTest: boolean };

/** The Screening Room's front page. The page loads the data; this draws it. */
export function Front({ picks, more, keeping, trailers, soon, seen, shelf, want, finished, finishedTotal }: {
  picks: Pick[]; more: PosterRow[]; keeping: Keeping[]; trailers: TrailerCard[]; soon: UpcomingRow[];
  seen: { left: number; total: number }; shelf: Wall; want: ShelfTitle[]; finished: ShelfTitle[]; finishedTotal: number;
}) {
  return (
    <BigScreen picks={picks}>
      <SeenBanner left={seen.left} total={seen.total} />
      {keeping.length > 0 && (
        <section aria-label="Keep watching" data-testid="shelf-grid-watching">
          <h2>Keep watching</h2>
          <ul className="scr-keep">
            {keeping.map((t) => {
              const src = tmdbImage(t.backdropPath, "w780") ?? tmdbImage(t.posterPath, "w780");
              const on = splitProviders(t.providers).tonight[0]?.service;
              return (
                <li key={t.titleId} data-testid="shelf-title" data-title-id={t.titleId}>
                  <Link href={`/screening/title/${t.kind}/${t.tmdbId}`} className="scr-wide">
                    {src && <Image src={src} alt="" width={780} height={439} unoptimized />}
                    <span><b>{t.name}</b>{t.isTest ? "test" : t.nextEpisodeDate ? `Next episode ${shortDate(t.nextEpisodeDate)}`
                      : t.seasons ? `${t.seasons} ${t.seasons === 1 ? "season" : "seasons"}` : ""}</span>
                    {on && <ServiceLogo service={on} />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Moods />
      {trailers.length > 0 && (
        <section aria-label="New trailers" data-testid="new-trailers">
          <div className="scr-head"><h2>New trailers</h2><Link href="/screening?tab=trailers" data-testid="all-trailers">See all</Link></div>
          <TrailerReel trailers={trailers} />
        </section>
      )}
      {soon.length > 0 && (
        <section aria-label="Coming up" data-testid="upcoming">
          <h2>Coming up</h2>
          <ul className="scr-reel">
            {soon.map((u) => (
              <li key={u.titleId} data-testid="upcoming-item">
                <PosterLink kind={u.kind} tmdbId={u.tmdbId} name={u.name} posterPath={u.posterPath} />
                <p className="scr-under">{u.name}<br /><span className="text-text-muted">{u.what === "episode" ? "New episode" : "Out"} {shortDate(u.on)}</span></p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {more.length > 0 && (
        <section aria-label="More for you" data-testid="for-you-more">
          <h2>More for you</h2>
          <ul className="scr-reel">
            {more.map((r) => (
              <li key={r.titleId} data-testid="for-you-card" data-title-id={r.titleId}>
                <PosterLink kind={r.kind} tmdbId={r.tmdbId} name={r.name} posterPath={r.posterPath} service={r.service} tag={r.isTest ? "test" : null} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <Shelves shelf={shelf} want={want} finished={finished} finishedTotal={finishedTotal} />
      <TmdbAttribution />
    </BigScreen>
  );
}
