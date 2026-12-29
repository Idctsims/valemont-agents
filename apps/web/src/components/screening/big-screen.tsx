"use client";

import { MagnifyingGlass } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { toned, type Tone } from "@/lib/pictures/tone";
import { serviceUrl, tmdbImage } from "@/lib/tmdb/services";

import { ServiceLogo } from "./poster";
import { ScreenTone } from "./screen";

export type Pick = {
  titleId: number; tmdbId: number; kind: "movie" | "tv"; name: string; year: string | null; because: string | null;
  service: string | null; backdropPath: string | null; posterPath: string | null; tone: Tone | null; isTest: boolean;
};

/** Tonight's six picks, one at a time on the big screen; the page takes the
 *  colour of the one that's up. The rest of the page comes as children. */
export function BigScreen({ picks, children }: { picks: Pick[]; children: React.ReactNode }) {
  const [at, setAt] = useState(0);
  const p = picks[Math.min(at, picks.length - 1)];
  const wide = p && (tmdbImage(p.backdropPath, "w1280") ?? tmdbImage(p.posterPath, "w780"));
  return (
    <div className="scene screen" style={toned(p?.tone)}>
      <ScreenTone page={p?.tone?.page ?? null} />
      <h1 className="sr-only">Screening Room</h1>
      {p ? (
        <section aria-label="For you" data-testid="for-you" className="scr-hero">
          {wide && <Image key={wide} src={wide} alt="" width={1280} height={720} unoptimized priority />}
          <Link href="/screening/find" aria-label="Search" data-testid="screening-find" className="scr-round"><MagnifyingGlass size={22} aria-hidden /></Link>
          <div className="scr-copy" data-testid="for-you-pick" data-title-id={p.titleId} aria-live="polite">
            {p.because && <p className="scr-why">Because you loved {p.because}</p>}
            <h2 className={p.name.length > 22 ? "scr-long" : undefined}>{p.name}</h2>
            <p>{[p.year, p.kind === "tv" ? "series" : "film", p.isTest && "test"].filter(Boolean).join(", ")}</p>
            <div className="scr-go">
              {p.service && (
                <a href={serviceUrl(p.service, p.name)} target="_blank" rel="noopener noreferrer" className="scr-white">
                  <ServiceLogo service={p.service} /> Watch on {p.service}
                </a>
              )}
              <Link href={`/screening/title/${p.kind}/${p.tmdbId}`} data-testid="for-you-open" className="scr-glass">See more</Link>
            </div>
            {picks.length > 1 && (
              <div role="group" aria-label="More picks" data-testid="for-you-list" className="scr-thumbs">
                {picks.map((x, i) => {
                  const src = tmdbImage(x.backdropPath, "w342") ?? tmdbImage(x.posterPath, "w185");
                  return (
                    <button key={x.titleId} type="button" aria-label={x.name} aria-pressed={x === p} onClick={() => setAt(i)}
                            data-testid="for-you-card" data-title-id={x.titleId}>
                      {src && <Image src={src} alt="" width={342} height={192} unoptimized />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section aria-label="For you" data-testid="for-you" className="scr-page">
          <p className="font-display text-4xl">Screening Room</p>
          <p data-testid="for-you-empty" className="scr-none mt-2">Nothing new to suggest tonight. Fresh picks come in overnight.</p>
        </section>
      )}
      <div className="scr-rows">{children}</div>
    </div>
  );
}
