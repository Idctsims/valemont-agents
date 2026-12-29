// How a card reads in the pack and the binder. Pure (e2e/arsenal-unit.spec.ts).

/** Remembers which day's pack is already open, so it stays open on the next visit. */
export const PACK_COOKIE = "vm-pack";

/** Where a card's picture is served from. */
export const refPic = (id: number, w: 480 | 960 = 480) => `/api/pic/ref/${id}?w=${w}`;

/** "Derek Jeter, Wikipedia" and "Netflix (Wikipedia)" name the page, not the thing. */
export function plainWork(work: string): string {
  const out = work
    .replace(/\s*\((?:Wikipedia|Wikiquote)\).*$/i, "")
    .replace(/,?\s*\b(?:Wikipedia|Wikiquote)\b.*$/i, "")
    .trim();
  return out || work;
}

/** The title's own words, or nothing when the source only repeats it. */
export function under(title: string, work: string): string | null {
  const plain = plainWork(work);
  return plain.toLowerCase() === title.trim().toLowerCase() ? null : plain;
}

/** The day's word over at most three lines, broken where it is said: dis, posi, tive. */
export function wordLines(lemma: string): string[] {
  if (/\s|-/.test(lemma)) return lemma.split(/[\s-]+/).slice(0, 3);
  const parts = lemma.match(/[^aeiouy]*[aeiouy]+(?:[^aeiouy]+$|[^aeiouy](?=[^aeiouy]))?|[^aeiouy]+$/gi) ?? [lemma];
  const size = Math.max(4, Math.ceil(lemma.length / 3));
  const lines: string[] = [];
  for (const p of parts) {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last.length + p.length <= size || lines.length === 3)) lines[lines.length - 1] = last + p;
    else lines.push(p);
  }
  return lines;
}
