// Ventures as places on the bay (the approved mock, owner, Dec 29): the
// drawing each one gets, and where it sits on the water. Pure: unit-tested in
// e2e/ventures-unit.spec.ts.

export const PLACES = ["sail", "time", "clip", "grow", "excu", "bank", "web"] as const;
export type Place = (typeof PLACES)[number];

const WORDS: [Place, RegExp][] = [
  ["sail", /\b(sail|beach|boat|yacht|marina|bay|water|club)\b/i],
  ["bank", /\b(capital|fund|bank|equity|holdings|office|law)\b/i],
  ["clip", /\b(clip\w*|video|film|studio|media)\b/i],
  ["grow", /\b(grow\w*|garden|farm|marketing|leads)\b/i],
  ["excu", /\b(excursion|travel|magazine|news|culture|cultural)\b/i],
  ["time", /\b(tim(e|ing)|artists?|management|talent|music)\b/i],
  ["web", /\b(web\w*|sites?|dev|software|app|code|ai)\b/i],
];

/** The drawing for a venture: from its name, then its tagline, else always the same one for its slug. */
export function placeOf(v: { name: string; slug: string; tagline?: string | null }): Place {
  for (const words of [v.name, v.tagline ?? ""]) {
    const hit = WORDS.find(([, re]) => re.test(words));
    if (hit) return hit[0];
  }
  let h = 0;
  for (const c of v.slug) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PLACES[h % PLACES.length];
}

/** Percent across, pixels down, pixels wide: phone, then desktop. */
export type Spot = { x: number; y: number; s: number; X: number; Y: number; S: number };

const SPOTS: Spot[] = [
  { x: 42, y: 92, s: 214, X: 31, Y: 120, S: 330 },
  { x: 5, y: 176, s: 122, X: 5, Y: 170, S: 190 },
  { x: 4, y: 344, s: 108, X: 73, Y: 110, S: 180 },
  { x: 36.5, y: 362, s: 108, X: 3, Y: 430, S: 170 },
  { x: 69, y: 364, s: 108, X: 76, Y: 360, S: 180 },
  { x: 14, y: 486, s: 112, X: 72, Y: 610, S: 190 },
  { x: 57, y: 486, s: 112, X: 42, Y: 520, S: 170 },
];
const ROW = 150;
const ROW_WIDE = 250;

/** Seven drawn spots, then rows of three below them. */
export function spotOf(i: number): Spot {
  if (i < SPOTS.length) return SPOTS[i];
  const n = i - SPOTS.length;
  const row = Math.floor(n / 3) + 1;
  const col = n % 3;
  return { x: 4 + col * 32.5, y: 486 + row * ROW + (col % 2) * 12, s: 108, X: 8 + col * 32, Y: 600 + row * ROW_WIDE, S: 180 };
}

/** How tall the water is for that many ventures. */
export function bayHeight(n: number): { phone: number; wide: number } {
  const rows = Math.max(0, Math.ceil((n - SPOTS.length) / 3));
  const base = n <= 1 ? { phone: 380, wide: 560 } : n <= 2 ? { phone: 400, wide: 560 } : n <= 5 ? { phone: 560, wide: 720 } : { phone: 690, wide: 900 };
  return { phone: base.phone + rows * ROW, wide: base.wide + rows * ROW_WIDE };
}

const NUM = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const word = (n: number) => NUM[n] ?? String(n);

export function litTitle(lit: number, all: number): string {
  if (!all) return "An empty bay";
  if (lit === all) return all === 1 ? "Lit" : `All ${word(all).toLowerCase()} lit`;
  return lit ? `${word(lit)} lit, ${word(all - lit).toLowerCase()} dark` : "All dark";
}

/** Easy first steps for a venture with none of its own. */
export const FIRST_STEPS = ["Write what it does in one sentence", "Show it to 3 people who'd pay", "List the first 5 people to call"];
