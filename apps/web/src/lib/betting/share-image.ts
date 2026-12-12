"use client";

import { createContext, domToBlob } from "modern-screenshot";

import type { PictureTiming } from "./parlay-share";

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
//
// Dec 12, still "stuck on Making the picture": in Safari, modern-screenshot 4.7.0 redraws the whole
// picture once more for EVERY embedded image, 100 ms apart and more (its fixSvgXmlDecode, for images
// Safari leaves blank on the first draw). The draw step grows with picture size x images: in WebKit
// one 13-leg ticket took 3.1 s, 40 legs 11.5 s, 100 legs 40.9 s (Chromium, which never loops: 0.5 s),
// and an iPhone is slower still. The redraws are capped at SAFARI_REDRAWS: the workaround stays,
// bounded. The count lives on the library's context (`drawImageCount`), so the context is made here.

const SAFARI_REDRAWS = 3;

const TRANSPARENT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const IMAGE_WAIT_MS = 6000;

/** Load every image under the node now, and wait for them (or the cap), never failing. Returns how many failed. */
async function loadImages(node: HTMLElement): Promise<number> {
  const imgs = Array.from(node.querySelectorAll("img"));
  for (const img of imgs) img.loading = "eager";
  const settled = Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined))));
  await Promise.race([settled, new Promise((r) => setTimeout(r, IMAGE_WAIT_MS))]);
  return imgs.filter((img) => !img.complete || img.naturalWidth === 0).length;
}

// modern-screenshot's debug mode times its steps with console.time / timeEnd. While one capture runs,
// those two are borrowed to record each step's duration instead of printing it (Dec 7, a diagnostic).
const STEPS: [string, string][] = [
  ["wait until load", "wait"], ["clone node", "clone"], ["embed web font", "fonts"], ["embed node", "embed"],
  ["image to canvas", "draw"], ["canvas to blob", "blob"],
];

async function timedSteps<T>(run: () => Promise<T>): Promise<{ value: T; steps: Record<string, number> }> {
  const steps: Record<string, number> = {};
  const started = new Map<string, number>();
  const { time, timeEnd } = console;
  console.time = (label?: string) => { started.set(label ?? "", performance.now()); };
  console.timeEnd = (label?: string) => {
    const at = started.get(label ?? "");
    const step = STEPS.find(([suffix]) => (label ?? "").endsWith(suffix));
    if (at !== undefined && step) steps[step[1]] = (steps[step[1]] ?? 0) + performance.now() - at;
  };
  try {
    return { value: await run(), steps };
  } finally {
    console.time = time;
    console.timeEnd = timeEnd;
  }
}

/** Safari's redraws, at most SAFARI_REDRAWS however many images the picture holds. The library counts
 *  up as it embeds each image; it reads the count back capped. Fails loudly if 4.7.0's field moved. */
export function capRedraws(context: { drawImageCount: number }): void {
  if (typeof context.drawImageCount !== "number") throw new Error("Couldn't make the picture (capture library changed).");
  let count = context.drawImageCount;
  Object.defineProperty(context, "drawImageCount", {
    configurable: true,
    enumerable: true,
    get: () => Math.min(count, SAFARI_REDRAWS),
    set: (v: number) => { count = v; },
  });
}

export async function captureCards(node: HTMLElement): Promise<{ blob: Blob; timing: PictureTiming }> {
  const t0 = performance.now();
  const failed = await loadImages(node);
  const photos = performance.now() - t0;
  const { value: blob, steps } = await timedSteps(async () => {
    const context = await createContext(node, {
      scale: 2,
      // The page's own background, read at run time (tokens only; no colour in code).
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      timeout: IMAGE_WAIT_MS,
      fetch: { placeholderImage: TRANSPARENT },
      debug: true,
    });
    capRedraws(context);
    return domToBlob(context);
  });
  if (!blob) throw new Error("Couldn't make the picture.");
  return { blob, timing: { total: performance.now() - t0, photos, steps, failed } };
}
