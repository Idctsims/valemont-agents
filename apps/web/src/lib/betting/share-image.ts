"use client";

import { domToBlob } from "modern-screenshot";

// The shared parlays as one picture (Dec 7, 2026): the real ticket cards,
// captured from the page so they look as they do in the app. Player photos and
// team logos come from ESPN's CDN, which answers Access-Control-Allow-Origin: *
// (checked Dec 7); one that fails to load is left transparent, the rest stays.
//
// The cards are drawn off-screen, where a loading="lazy" image never loads:
// modern-screenshot then waits out its timeout before drawing (Dec 7, "stuck on
// Making the picture": 30 s per capture in WebKit and Chromium). So every image
// is switched to eager and given a short wait first, and the capture's own
// wait is capped.

const TRANSPARENT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const IMAGE_WAIT_MS = 6000;

/** Load every image under the node now, and wait for them (or the cap), never failing. */
async function loadImages(node: HTMLElement): Promise<void> {
  const imgs = Array.from(node.querySelectorAll("img"));
  for (const img of imgs) img.loading = "eager";
  const settled = Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
  await Promise.race([settled, new Promise((r) => setTimeout(r, IMAGE_WAIT_MS))]);
}

export async function captureCards(node: HTMLElement): Promise<Blob> {
  await loadImages(node);
  const blob = await domToBlob(node, {
    scale: 2,
    // The page's own background, read at run time (tokens only; no colour in code).
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    timeout: IMAGE_WAIT_MS,
    fetch: { placeholderImage: TRANSPARENT },
  });
  if (!blob) throw new Error("Couldn't make the picture.");
  return blob;
}
