"use client";

import { CaretLeft, Play } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import { tmdbImage } from "@/lib/tmdb/services";

import { playerUrl } from "./trailer-player";

/** The wide picture across the top; Trailer plays right there. */
export function TitleHero({ name, backdropPath, posterPath, trailerKey, menu }: {
  name: string; backdropPath: string | null; posterPath: string | null; trailerKey: string | null; menu: React.ReactNode;
}) {
  const [playing, setPlaying] = useState(false);
  const src = tmdbImage(backdropPath, "w1280") ?? tmdbImage(posterPath, "w780");
  return (
    <>
      <div data-testid="title-hero" data-playing={playing} data-bare={!src && !trailerKey} className="scr-top">
        {playing && trailerKey ? (
          <iframe src={playerUrl(trailerKey)} title={`${name} trailer`} data-testid="title-trailer"
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        ) : (
          <>
            {src && <Image src={src} alt="" width={1280} height={720} unoptimized priority data-testid="title-backdrop" />}
            {trailerKey && (
              <button type="button" onClick={() => setPlaying(true)} data-testid="title-trailer-button" className="scr-roll">
                <Play size={18} weight="fill" aria-hidden /> Trailer
              </button>
            )}
          </>
        )}
      </div>
      <div className="scr-bar">
        {playing ? (
          <button type="button" onClick={() => setPlaying(false)} aria-label="Stop the trailer" className="scr-round"><CaretLeft size={22} weight="bold" aria-hidden /></button>
        ) : (
          <Link href="/screening" aria-label="Back to the Screening Room" data-testid="title-back" className="scr-round"><CaretLeft size={22} weight="bold" aria-hidden /></Link>
        )}
        {!playing && menu}
      </div>
    </>
  );
}
