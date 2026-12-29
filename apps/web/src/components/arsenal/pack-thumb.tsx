"use client";

import { useState } from "react";

import { refPic } from "@/lib/arsenal/pack";
import type { Room } from "@/lib/arsenal/types";

/** A card's picture at thumbnail size, on its room's colour when there is none. */
export function PackThumb({ id, room }: { id: number; room: Room }) {
  const [bare, setBare] = useState(false);
  return (
    <span className={`past-pic pc-${room}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {!bare && <img src={refPic(id)} alt="" loading="lazy" onError={() => setBare(true)} />}
    </span>
  );
}
