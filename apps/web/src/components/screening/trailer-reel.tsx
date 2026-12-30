"use client";

import { Play } from "@phosphor-icons/react";
import Image from "next/image";

import { storyPic } from "@/lib/pictures/find";
import type { TrailerCard } from "@/lib/screening/trailers";

import { useTrailerPlayer } from "./trailer-player";

/** New trailers: tap one and it plays over the page. */
export function TrailerReel({ trailers }: { trailers: TrailerCard[] }) {
  const { play, player } = useTrailerPlayer();
  return (
    <>
      <ul data-testid="trailer-reel" className="scr-reel">
        {trailers.map((t) => (
          <li key={t.id} className="scr-trail">
            <button type="button" className="scr-wide" onClick={() => play(t)} aria-label={`Play ${t.name}, ${t.line}`}>
              <Image src={storyPic(t.id)} alt="" width={480} height={270} unoptimized loading="lazy" />
              <span><b>{t.name}</b>{t.line}</span>
              <i className="scr-play"><Play size={16} weight="fill" aria-hidden /></i>
            </button>
          </li>
        ))}
      </ul>
      {player}
    </>
  );
}
