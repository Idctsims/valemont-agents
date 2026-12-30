"use client";

import { useRef, useState } from "react";

import { sendOpen } from "@/components/feed/use-reactions";
import type { TrailerCard } from "@/lib/screening/trailers";

/** YouTube's privacy-enhanced player, already asked to play. */
export const playerUrl = (key: string) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?autoplay=1&playsinline=1&rel=0`;

/** Tap a trailer and it plays over the page. Render `player` once beside the buttons that call `play`. */
export function useTrailerPlayer() {
  const [on, setOn] = useState<TrailerCard | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  const play = (t: TrailerCard) => {
    sendOpen(t.id, "screening");
    if (!t.videoKey) return void window.open(t.url, "_blank", "noopener");
    setOn(t);
    box.current?.showModal();
  };
  const player = (
    <dialog ref={box} className="scr-player" aria-label={on ? `${on.name} trailer` : "Trailer"} onClose={() => setOn(null)}
            onClick={(e) => { if (e.target === e.currentTarget) box.current?.close(); }}>
      {on?.videoKey && (
        <iframe src={playerUrl(on.videoKey)} title={`${on.name} trailer`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      )}
      <p><b>{on?.name}</b><button type="button" onClick={() => box.current?.close()}>Close</button></p>
    </dialog>
  );
  return { play, player };
}
