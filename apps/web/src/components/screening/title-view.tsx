import Image from "next/image";
import Link from "next/link";

import { JustWatchAttribution, TmdbAttribution } from "@/components/screening/attribution";
import { TitleActions, TitleMore } from "@/components/screening/title-actions";
import { Fold } from "@/components/ui/fold";
import { toned, type Tone } from "@/lib/pictures/tone";
import { likeHref } from "@/lib/screening/like";
import { chicagoDay, longDate, runLength, yearOf, type Shelf } from "@/lib/screening/types";
import type { TitleDetails } from "@/lib/tmdb/client";
import { serviceUrl, splitProviders, tmdbImage, type ProviderRow } from "@/lib/tmdb/services";

import { PosterLink, ServiceLogo } from "./poster";
import { ScreenTone } from "./screen";
import { TitleHero } from "./title-hero";

// One title (the approved mock, owner, Dec 29, built on the Letterboxd-style
// page of Nov 22; docs/screening.md §9), painted in its own colour: the wide
// picture with the trailer in it; the name, who made it, the poster; where to
// watch it tonight; your buttons; what it's about; who's in it; more like it.

type Target = { titleId: number } | { kind: "movie" | "tv"; tmdbId: number };
type Reaction = "love" | "neutral" | "not_interested" | null;

export function TitleView({ t, shelf, reaction, target, tone }: {
  t: TitleDetails; shelf: Shelf | null; reaction: Reaction; target: Target; tone: Tone | null;
}) {
  const where = splitProviders(t.providers);
  const elsewhere = where.otherStream.length + where.rent.length + where.buy.length;
  const year = yearOf(t.releaseDate);
  const [first, ...rest] = where.tonight;
  const rent = where.rent[0];
  // Only what's still ahead: a date gone by says nothing the year doesn't.
  const today = chicagoDay();
  const next = t.kind === "tv"
    ? t.nextEpisodeDate && t.nextEpisodeDate >= today && `Next episode ${longDate(t.nextEpisodeDate)}`
    : t.releaseDate && t.releaseDate > today && `Out ${longDate(t.releaseDate)}`;
  const length = t.kind === "tv"
    ? t.seasons ? `${t.seasons} ${t.seasons === 1 ? "season" : "seasons"}` : null
    : t.runtime ? runLength(t.runtime) : null;

  return (
    <article data-testid="title-page" data-kind={t.kind} data-tmdb-id={t.tmdbId} className="scene screen relative" style={toned(tone)}>
      <ScreenTone page={tone?.page ?? null} />
      <TitleHero name={t.name} backdropPath={t.backdropPath} posterPath={t.posterPath} trailerKey={t.trailerKey}
                 menu={<TitleMore target={target} reaction={reaction} />} />
      <div className="scr-body">
        <div className="scr-id">
          <div>
            <h1 data-testid="title-name">{t.name}</h1>
            <p>
              <span>{year ?? "Date unknown"}</span><span>{t.kind === "tv" ? "Series" : "Film"}</span>
              {length && <span data-testid="title-runtime">{length}</span>}
            </p>
            {t.makers && <p className="scr-by" data-testid="title-makers">{t.makers.label} <b>{t.makers.names.join(", ")}</b></p>}
          </div>
          {t.posterPath && <div className="scr-p"><Image src={tmdbImage(t.posterPath, "w342")!} alt={`${t.name} poster`} width={342} height={513} unoptimized /></div>}
        </div>

        {/* Where it's on tonight: the first service as the button, the rest as their marks. */}
        <div data-testid="where-to-stream" className="scr-go">
          {first ? (
            <ul data-testid="tonight" className="contents">
              {[first, ...rest].map((p, i) => (
                <li key={p.service} data-testid="tonight-service">
                  <a href={serviceUrl(p.service, t.name)} target="_blank" rel="noopener noreferrer" className={i ? "scr-glass" : "scr-white"}>
                    <ServiceLogo service={p.service} logo={p.logo} />
                    {i ? <span className="sr-only">Watch on {p.service}</span> : <span>Watch on {p.service}{p.kind === "ads" ? ", with ads" : p.kind === "free" ? ", free" : ""}</span>}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <>
              {rent && <a href={t.providers.link ?? "https://www.justwatch.com/us"} target="_blank" rel="noopener noreferrer" className="scr-white scr-white-bare">Rent on {rent.name}</a>}
              <p data-testid="tonight-none" className="scr-none">Not on your services</p>
            </>
          )}
          {next && <p data-testid="title-date" className="font-semibold">{next}</p>}
        </div>

        <TitleActions target={target} kind={t.kind} shelf={shelf} reaction={reaction} />

        {t.tagline && <p data-testid="title-tagline" className="scr-line">{t.tagline}</p>}
        {t.overview && <p data-testid="title-overview" className="scr-over">{t.overview}</p>}

        {t.cast.length > 0 && (
          <section aria-label="Who's in it" data-testid="title-cast">
            <h2>Who’s in it</h2>
            <ul className="scr-reel">
              {t.cast.map((c) => {
                const src = tmdbImage(c.photo, "w185");
                return (
                  <li key={c.id} className="scr-face">
                    {src ? <Image src={src} alt="" width={185} height={278} unoptimized loading="lazy" />
                      : <i aria-hidden className="not-italic">{c.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}</i>}
                    <b>{c.name}</b>{c.role && <span>{c.role}</span>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section aria-label="More like this" data-testid="title-similar">
          <div className="scr-head">
            <h2>More like this</h2>
            <Link data-testid="title-more-like" href={likeHref(t.kind, t.tmdbId, t.name, year)}>Ask Wags</Link>
          </div>
          {t.similar.length > 0 && (
            <ul className="scr-reel">{t.similar.map((s) => <li key={`${s.kind}:${s.tmdbId}`}><PosterLink {...s} /></li>)}</ul>
          )}
        </section>

        {elsewhere > 0 && (
          <div data-testid="rent-buy" className="mt-7">
            <Fold label="Other ways to watch" count={elsewhere} testId="rent-buy-fold">
              {where.otherStream.length > 0 && <Group label="Streaming" rows={where.otherStream} />}
              {where.rent.length > 0 && <Group label="Rent" rows={where.rent} />}
              {where.buy.length > 0 && <Group label="Buy" rows={where.buy} />}
            </Fold>
          </div>
        )}
        <JustWatchAttribution link={t.providers.link} />
      </div>
      <TmdbAttribution />
    </article>
  );
}

function Group({ label, rows }: { label: string; rows: ProviderRow[] }) {
  return (
    <li className="py-3">
      <p className="text-sm text-text-muted">{label}</p>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {rows.map((p) => (
          <li key={p.id} className="inline-flex items-center gap-2 text-sm"><ServiceLogo service={p.name} logo={p.logo} />{p.name}</li>
        ))}
      </ul>
    </li>
  );
}
