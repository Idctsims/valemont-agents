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
                 rot: 0, z: Math.max(0, ...existing.map((e) => e.z)) + 1, cutout: true });
}

/** A tag as it reads on the page: "dinner" is "Dinner". */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Comma-separated occasions, cleaned: at most 6, each 1-30 characters. */
export function parseOccasions(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().slice(0, 30)).filter(Boolean))].slice(0, 6);
}

// Where each part of an outfit lies when it is laid out for you (the redesign: the closet's fit, on the bed).
const LAID: Record<string, [x: number, y: number, w: number, rot: number]> = {
  head: [195, 160, 290, -8], top: [570, 300, 580, 0], outer: [700, 310, 540, 3], bottom: [660, 740, 400, 4],
  shoes: [255, 810, 400, -4], accessories: [175, 500, 200, 0],
};

/** An outfit laid out head to toe: a layer beside its top, several of one kind stepped so each shows. */
export function layOut(pieces: { id: number; slot: string }[]): Placed[] {
  const layered = pieces.some((p) => p.slot === "outer") && pieces.some((p) => p.slot === "top");
  const seen = new Map<string, number>();
  return pieces.slice(0, 30).map((p, i) => {
    const slot = LAID[p.slot] ? p.slot : "accessories";
    const n = seen.get(slot) ?? 0;
    seen.set(slot, n + 1);
    const [x, y, w, rot] = LAID[slot];
    const left = layered && slot === "top" ? -230 : 0;
    return place({ piece_id: p.id, x: x + left + n * 60, y: y + n * 90, w: layered && slot === "top" ? 500 : w, rot, z: i + 1, cutout: true });
  });
}

/** Tonight's fit before you touch anything: one owned piece for each part, a different set each day. */
export function outfitFor(pieces: { id: number; slot: string; status: string }[], day: number): number[] {
  const out: number[] = [];
  for (const slot of ["head", "outer", "top", "bottom", "shoes"]) {
    const own = pieces.filter((p) => p.slot === slot && p.status === "owned");
    if (own.length) out.push(own[(day + slot.length) % own.length].id);
  }
  return out;
}

/** Putting a piece on or taking it off: one per part, any number of accessories. */
export function wear(on: number[], piece: { id: number; slot: string }, pieces: { id: number; slot: string }[]): number[] {
  if (on.includes(piece.id)) return on.filter((x) => x !== piece.id);
  const slotOf = new Map(pieces.map((p) => [p.id, p.slot]));
  return [...on.filter((x) => piece.slot === "accessories" || slotOf.get(x) !== piece.slot), piece.id];
}

/** The bed's empty places: every part of an outfit nothing on it fills yet (accessories are extra). */
export function openPlaces(slots: string[]): { slot: string; x: number; y: number }[] {
  const has = new Set(slots);
  const spot: Record<string, [number, number]> = { head: [180, 150], top: [560, 260], outer: [150, 480], bottom: [690, 720], shoes: [260, 850] };
  return Object.entries(spot).filter(([slot]) => !has.has(slot)).map(([slot, [x, y]]) => ({ slot, x, y }));
}

/** Where a new piece goes: its part's own place when that is free, else beside the rest. */
export function spotFor(existing: { placed: Placed; slot: string }[], piece: { id: number; slot: string }): Placed {
  const placed = existing.map((e) => e.placed);
  if (existing.some((e) => e.slot === piece.slot)) return nextSpot(placed, piece.id);
  const [x, y] = piece.slot === "outer" ? [230, 480] : [0, 0];
  const laid = { ...layOut([piece])[0], z: Math.max(0, ...placed.map((e) => e.z)) + 1 };
  // A layer under a top goes to the side of the bed; everything else has its own place.
  return x && existing.some((e) => e.slot === "top") ? place({ ...laid, x, y, w: 380, rot: -4 }) : laid;
}
