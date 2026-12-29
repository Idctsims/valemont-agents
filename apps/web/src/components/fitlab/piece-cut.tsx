"use client";

import { useEffect, useState } from "react";

import type { BoardPiece } from "@/lib/fitlab/fits";

import { cutPicture } from "./fit-image";
import { PieceArt } from "./fit-table";

// A piece as if it were lying there (the redesign, owner, Dec 29): the stored
// cutout when there is one, else its plain background cleared here in the
// browser (nothing is stored). A photo whose background isn't plain stays a
// photo, on a small print.

const made = new Map<number, Promise<string | null>>();

function cutFor(piece: BoardPiece): Promise<string | null> {
  const had = made.get(piece.id);
  if (had) return had;
  const p = cutPicture(piece).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null);
  made.set(piece.id, p);
  return p;
}

export function PieceCut({ piece, className = "" }: { piece: BoardPiece; className?: string }) {
  const [url, setUrl] = useState<string | null | undefined>(piece.cutoutUrl ?? undefined);
  useEffect(() => {
    if (piece.cutoutUrl || !piece.image) return;
    let on = true;
    void cutFor(piece).then((u) => { if (on) setUrl(u); });
    return () => { on = false; };
  }, [piece]);
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" draggable={false} data-cut="true" className={`cut ${className}`} />;
  }
  if (!piece.image) return <span className={`cut-none ${className}`}>{piece.title ?? piece.category}</span>;
  // Until the background is cleared the print holds its place, unseen.
  return <span className={`cut-print ${url === undefined ? "invisible" : ""} ${className}`}><PieceArt piece={{ ...piece, title: "" }} cutout={false} /></span>;
}
