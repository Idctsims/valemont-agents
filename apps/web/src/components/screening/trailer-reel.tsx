"use client";

import { Play } from "@phosphor-icons/react";
import Image from "next/image";
import { useRef, useState } from "react";

import { sendOpen } from "@/components/feed/use-reactions";
import { storyPic } from "@/lib/pictures/find";

export type TrailerCard = { id: number; name: string; line: string; url: string; videoKey: string | null };

/** YouTube's privacy-enhanced player, already asked to play. */
export const playerUrl = (key: string) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&playsinline=1&rel=0`;

/** New trailers: tap one and it plays over the page. */
export function TrailerReel({ trailers }: { trailers: TrailerCard[] }) {
  const [on, setOn] = useState<TrailerCard | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  const play = (t: TrailerCard) => {
    sendOpen(t.id, "screening");
    if (!t.videoKey) return void window.open(t.url, "_blank", "noopener");
    setOn(t);
    box.current?.showModal();
  };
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
      <dialog ref={box} className="scr-player" aria-label={on ? `${on.name} trailer` : "Trailer"} onClose={() => setOn(null)}
              onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
        {on?.videoKey && (
          <iframe src={playerUrl(on.videoKey)} title={`${on.name} trailer`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        )}
        <p><b>{on?.name}</b><button type="button" onClick={() => box.current?.close()}>Close</button></p>
      </dialog>
    </>
  );
}
