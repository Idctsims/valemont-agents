// Your uniform (the approved mock, owner, Dec 29): Style DNA's pieces split
// head to toe, each with a photo from a look the owner marked, and what the
// looks are finished with. Pure: only what Style DNA and detection already say.

export const PARTS = ["head", "under", "over", "legs", "feet"] as const;
export type Part = (typeof PARTS)[number];
export const PART_LABEL: Record<Part, string> = { head: "Head", under: "Underneath", over: "On top", legs: "Legs", feet: "Feet" };

const WORDS: [Part, RegExp][] = [
  ["feet", /\b(boots?|sneakers?|shoes?|loafers?|slippers?|clogs?|sandals?|trainers?)\b/i],
  ["legs", /\b(jeans?|denim|pants?|trousers?|chinos?|shorts|jorts|cargos?|joggers?)\b/i],
  ["head", /\b(caps?|hats?|beanies?)\b/i],
  ["under", /\b(tees?|t-shirts?|thermals?|henleys?|tanks?|undershirts?)\b/i],
  ["over", /\b(shirts?|polos?|flannels?|hoodies?|sweaters?|sweatshirts?|pullovers?|half-zips?|quarter-zips?|jackets?|vests?|coats?|cardigans?|overshirts?)\b/i],
];

export function partOf(text: string): Part | null {
  return WORDS.find(([, re]) => re.test(text))?.[0] ?? null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Each part's line, from the pieces Style DNA says the owner comes back to: two at most. */
export function uniformLines(staples: string[]): { part: Part; line: string }[] {
  return PARTS.flatMap((part) => {
    const own = staples.filter((s) => partOf(s) === part).slice(0, 2);
    return own.length ? [{ part, line: cap(own.join(", or ")) }] : [];
  });
}

export type WornItem = { id: number; look: number; category: string; slot: string | null; color?: string | null; box: [number, number, number, number] };

const tokens = (s: string) => new Set(s.toLowerCase().match(/[a-z]{3,}/g) ?? []);

/** One detected item per part to show: the one closest to the part's line, then the largest in its photo;
 *  a different look for each part when there is one. */
export function uniformPicks(lines: { part: Part; line: string }[], items: WornItem[]): Partial<Record<Part, WornItem>> {
  const out: Partial<Record<Part, WornItem>> = {};
  const used = new Set<number>();
  for (const { part, line } of lines) {
    const want = tokens(line);
    const scored = items.filter((i) => i.slot !== "accessories" && partOf(i.category) === part).map((i) => {
      const hits = [...tokens(`${i.category} ${i.color ?? ""}`)].filter((w) => want.has(w)).length;
      const area = ((i.box[2] - i.box[0]) * (i.box[3] - i.box[1])) / 1_000_000;
      return { i, score: hits + area * 3 - (used.has(i.look) ? 2 : 0) };
    }).sort((a, b) => b.score - a.score || a.i.id - b.i.id);
    if (scored[0]) { out[part] = scored[0].i; used.add(scored[0].i.look); }
  }
  return out;
}

const FINISH: [string, RegExp][] = [
  ["a watch", /watch/i], ["a wallet chain", /wallet chain/i], ["a necklace", /necklace|pendant/i], ["bracelets", /bracelet/i],
  ["rings", /\brings?\b/i], ["glasses", /glasses/i], ["an earring", /earring/i], ["a belt", /\bbelt\b/i], ["a scarf", /scarf/i], ["a bag", /\bbag\b|backpack/i],
];

/** What the looks are finished with, the most worn first (counted once a look), four at most. */
export function finishedWith(items: WornItem[]): string | null {
  const acc = items.filter((i) => i.slot === "accessories");
  const n = FINISH.map(([label, re], k) => ({ label, k, looks: new Set(acc.filter((i) => re.test(i.category)).map((i) => i.look)).size }))
    .filter((x) => x.looks > 0).sort((a, b) => b.looks - a.looks || a.k - b.k).slice(0, 4).map((x) => x.label);
  if (n.length === 0) return null;
  return `${cap(n.length === 1 ? n[0] : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`)}.`;
}

/** Where the summary says the owner's style is going ("you're moving toward ..."), or null. */
export function heading(summary: string): string | null {
  const m = /\bmoving towards? ([^.;]{4,90})/i.exec(summary);
  return m ? cap(m[1].trim().replace(/,\s*(and|but|while)\b.*$/i, "")) : null;
}

/** The palette color a line names ("tan work boots"), else the part's turn in the palette. */
export function lineHex(line: string, palette: { name: string; hex: string }[], turn: number): string | null {
  const words = tokens(line);
  return (palette.find((c) => [...tokens(c.name)].some((w) => words.has(w))) ?? palette[turn % Math.max(1, palette.length)])?.hex ?? null;
}

/** An item's box made taller, evenly above and below as far as the photo goes, so a cap or a pair of boots
 *  still reads in a tall panel. Boxes are 0-1000 of the photo's own width and height. */
export function roomierBox(box: WornItem["box"], width: number, height: number, ratio = 1.4): WornItem["box"] {
  const [x0, y0, x1, y1] = box;
  const want = ((((x1 - x0) * width) * ratio) / height - (y1 - y0)) / 2;
  const grow = Math.max(0, Math.min(want, y0, 1000 - y1));
  return [x0, Math.round(y0 - grow), x1, Math.round(y1 + grow)];
}

/** Dark words on a light color. */
export function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255) > 150;
}
