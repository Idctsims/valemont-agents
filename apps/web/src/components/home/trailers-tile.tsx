"use client";

import { Play } from "@phosphor-icons/react";
import Link from "next/link";

import { useTrailerPlayer } from "@/components/screening/trailer-player";
import { storyPic } from "@/lib/pictures/find";
import type { TrailerCard } from "@/lib/screening/trailers";

/** The newest trailers, one a title. Tap one and it plays right here. */
export function TrailersTile({ trailers }: { trailers: TrailerCard[] }) {
  const { play, player } = useTrailerPlayer();
  const [top, ...rest] = trailers;
  return (
    <section aria-label="New trailers" data-testid="tile-trailers" className="tile tile-wide tile-tall tile-trailers">
      <div className="trailer-bar"><span>New trailers</span><Link href="/screening?tab=trailers">See all</Link></div>
      <button type="button" className="trailer-top" onClick={() => play(top)} aria-label={`Play ${top.name}, ${top.line}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <span className="trailer-pic"><img src={storyPic(top.id, 960)} alt="" loading="lazy" /></span>
        <span className="trailer-name">
          <span className="min-w-0"><b className="font-display">{top.name}</b><span>{top.line}</span></span>
          <i><Play size={18} weight="fill" aria-hidden /></i>
        </span>
      </button>
      {rest.length > 0 && (
        <div className="trailer-next">
          {rest.slice(0, 3).map((t) => (
            <button key={t.id} type="button" onClick={() => play(t)} aria-label={`Play ${t.name}, ${t.line}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <i><img src={storyPic(t.id)} alt="" loading="lazy" /></i>
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      )}
      {player}
    </section>
  );
}
