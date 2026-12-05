// The board (Fit Lab 6.3; owner §0.14: B, the table / flat lay). Pure layout
// helpers shared by the board, the gallery and the export, unit-tested.
// Positions are in thousandths of the table: x and y are a piece's centre,
// w its width; its height follows its picture's proportions.

export const TABLE_ASPECT = 4 / 5; // width / height
export const BACKGROUNDS = ["surface-2", "surface", "surface-3", "bg", "wood"] as const;
export type Background = (typeof BACKGROUNDS)[number];
export const SEASONS = ["spring", "summer", "fall", "winter", "any"] as const;

export type Placed = { piece_id: number; x: number; y: number; w: number; rot: number; z: number; cutout: boolean };

/** The Inspo image a fit is compared against (db/107): its extraction, a signed link (null if it couldn't be signed). */
export type InspoImage = { id: number; url: string | null; width: number; height: number };

/** Where the side-by-side export puts the inspo: contained in a W x H panel, centred. */
export function containIn(w: number, h: number, W: number, H: number): { x: number; y: number; w: number; h: number } {
  if (w <= 0 || h <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const s = Math.min(W / w, H / h);
  const dw = w * s;
  const dh = h * s;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}

const clamp =(v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function place(p: Placed): Placed {
  return {
    piece_id: p.piece_id,
    x: Math.round(clamp(p.x, 0, 1000)),
    y: Math.round(clamp(p.y, 0, 1000)),
    w: Math.round(clamp(p.w, 20, 1000)),
    rot: Math.round(((((p.rot + 180) % 360) + 360) % 360) - 180),
    z: Math.round(clamp(p.z, 0, 99)),
    cutout: !!p.cutout,
  };
}

/** Where a new piece lands: staggered so several added in a row don't stack exactly. */
export function nextSpot(existing: Placed[], pieceId: number): Placed {
  const n = existing.length;
  return place({ piece_id: pieceId, x: 300 + (n % 3) * 200, y: 250 + (Math.floor(n / 3) % 3) * 250, w: 320,
                 rot: 0, z: Math.max(0, ...existing.map((e) => e.z)) + 1, cutout: false });
}

/** Comma-separated occasions, cleaned: at most 6, each 1-30 characters. */
export function parseOccasions(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().slice(0, 30)).filter(Boolean))].slice(0, 6);
}
