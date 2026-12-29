// The free cutout (Fit Lab 6.3; owner, Nov 30: flood-fill first). A product
// photo on a plain ground loses its ground: starting from every edge pixel
// close to the corners' colour, a flood fill clears every connected pixel of
// that colour. Pure: RGBA pixels in, alpha cleared in place. The stronger
// model (AGPL, owner-approved as the fallback) is a follow-up of its own.

export const TOLERANCE = 38;
/** Below or above these shares of the image cleared, the ground wasn't plain: keep the photo. */
export const MIN_CLEARED = 0.05;
export const MAX_CLEARED = 0.92;

function dist(d: Uint8ClampedArray, i: number, c: [number, number, number]): number {
  return Math.max(Math.abs(d[i] - c[0]), Math.abs(d[i + 1] - c[1]), Math.abs(d[i + 2] - c[2]));
}

/** The ground's colour from the four corners, or null if they disagree (no plain ground). */
export function groundColour(d: Uint8ClampedArray, w: number, h: number, tol = TOLERANCE): [number, number, number] | null {
  const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + (w - 1)) * 4];
  const c: [number, number, number] = [0, 1, 2].map((k) => Math.round(corners.reduce((s, i) => s + d[i + k], 0) / 4)) as [number, number, number];
  return corners.every((i) => dist(d, i, c) <= tol) ? c : null;
}

/** Clears the ground connected to the edges. Returns the share of pixels cleared (0 when there is no plain ground). */
export function floodRemove(d: Uint8ClampedArray, w: number, h: number, tol = TOLERANCE): number {
  const ground = groundColour(d, w, h, tol);
  if (!ground) return 0;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (p: number) => {
    if (!seen[p] && dist(d, p * 4, ground) <= tol) {
      seen[p] = 1;
      stack.push(p);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  let cleared = 0;
  while (stack.length) {
    const p = stack.pop()!;
    d[p * 4 + 3] = 0;
    cleared++;
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (y > 0) push(p - w);
    if (y < h - 1) push(p + w);
  }
  return cleared / (w * h);
}

/** Did the cutout work: some ground cleared, but not the whole picture? */
export const cutoutUsable = (share: number) => share >= MIN_CLEARED && share <= MAX_CLEARED;

/** After a cut: the smallest box holding what is left, with the edge pixels half cleared. Null when less than
 *  a third of that box is left, which means the cut ate into the piece. */
export function trimBox(d: Uint8ClampedArray, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1, kept = 0;
  const edge: number[] = [];
  for (let p = 0; p < w * h; p++) {
    if (d[p * 4 + 3] === 0) continue;
    const x = p % w;
    const y = (p - x) / w;
    kept++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if ((x > 0 && d[p * 4 - 1] === 0) || (x < w - 1 && d[p * 4 + 7] === 0)
      || (y > 0 && d[(p - w) * 4 + 3] === 0) || (y < h - 1 && d[(p + w) * 4 + 3] === 0)) edge.push(p);
  }
  if (x1 < 0) return null;
  const box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  if (kept / (box.w * box.h) < 1 / 3) return null;
  for (const p of edge) d[p * 4 + 3] = 110;
  return box;
}
