// The Lookbook redesign (the approved mock, Dec 1;
// apps/web/design-mocks/fitlab-mock.html): the pure parts its views share.

/** A colour from the model or the database, only when it is #rrggbb (it lands in a style attribute). */
export function safeHex(v: unknown): string | null {
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null;
}

export type StripPart = { pieceId: number; hex: string | null; share: number };

/**
 * The fit's colours by how much of the table each covers: a piece's drawn
 * area grows with its width squared (its height follows its picture), so
 * w² is the weight. One entry per piece, largest first, shares in whole %.
 */
export function colourStrip(layout: { piece_id: number; w: number }[], colours: { pieceId: number; hex: unknown }[]): StripPart[] {
  const weight = new Map<number, number>();
  for (const l of layout) if (!weight.has(l.piece_id)) weight.set(l.piece_id, Math.max(1, l.w) ** 2);
  const sum = [...weight.values()].reduce((a, b) => a + b, 0);
  if (sum === 0) return [];
  const hex = new Map(colours.map((c) => [c.pieceId, safeHex(c.hex)]));
  return [...weight.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([pieceId, w]) => ({ pieceId, hex: hex.get(pieceId) ?? null, share: Math.round((w / sum) * 100) }));
}

/** Build's numbered pins: the centre of each item's box (0-1000), as a % of the image. */
export function pinsFor(items: { id: number; box: number[] }[]): { id: number; n: number; left: number; top: number }[] {
  return items.map((i, k) => ({
    id: i.id, n: k + 1,
    left: Math.round((i.box[0] + i.box[2]) / 20),
    top: Math.round((i.box[1] + i.box[3]) / 20),
  }));
}

/** The Build bar: how many pieces, their total when every one has a price in one currency, and how many are wants. */
export function buildTotal(pieces: { price: number | null; currency: string | null; status: string }[]): {
  count: number; total: number | null; currency: string | null; toBuy: number;
} {
  const toBuy = pieces.filter((p) => p.status === "want").length;
  const currencies = new Set(pieces.map((p) => p.currency));
  const priced = pieces.length > 0 && pieces.every((p) => p.price !== null && p.currency !== null) && currencies.size === 1;
  return {
    count: pieces.length,
    total: priced ? Math.round(pieces.reduce((a, p) => a + (p.price ?? 0), 0) * 100) / 100 : null,
    currency: priced ? pieces[0].currency : null,
    toBuy,
  };
}

/** The Style DNA page's tape-measure band: your sizes from the size profile, the optional ones only when filled. */
export function sizeCells(p: {
  height_in: number; tops: { letter: string; tall: boolean }; waist: number; inseam: number;
  shoe: { size: number; width?: string }; hat?: string; trouser_break?: string;
}): { value: string; label: string }[] {
  // Round first, then split: 71.96 in is 6'0", never 5'12".
  const tenths = Math.round(p.height_in * 10);
  const ft = Math.floor(tenths / 120);
  const inch = (tenths - ft * 120) / 10;
  const cells = [
    { value: `${ft}′${inch}″`, label: "Height" },
    { value: `${p.tops.letter}${p.tops.tall ? "T" : ""}`, label: "Tops" },
    { value: `${p.waist}×${p.inseam}`, label: "Waist × inseam" },
    { value: `${p.shoe.size}${p.shoe.width ? ` ${p.shoe.width}` : ""}`, label: "Shoes" },
  ];
  if (p.hat) cells.push({ value: p.hat, label: "Hat" });
  if (p.trouser_break) cells.push({ value: p.trouser_break[0].toUpperCase() + p.trouser_break.slice(1), label: "Trouser break" });
  return cells;
}
