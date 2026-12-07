"use client";

import { domToBlob } from "modern-screenshot";

// The shared parlays as one picture (Dec 7, 2026): the real ticket cards,
// captured from the page so they look as they do in the app. Player photos and
// team logos come from ESPN's CDN, which answers Access-Control-Allow-Origin: *
// (checked Dec 7); one that fails to load is left transparent, the rest stays.

const TRANSPARENT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

export async function captureCards(node: HTMLElement): Promise<Blob> {
  const blob = await domToBlob(node, {
    scale: 2,
    // The page's own background, read at run time (tokens only; no colour in code).
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    fetch: { placeholderImage: TRANSPARENT },
  });
  if (!blob) throw new Error("Couldn't make the picture.");
  return blob;
}
