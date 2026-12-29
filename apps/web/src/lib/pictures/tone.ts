// A title's own colour, dark enough for white words: the page is painted with
// it. Pure; lib/screening/big.ts reads the picture.

export type Tone = { page: string; panel: string };

const two = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, "0");

/** Hue in degrees, saturation and lightness 0-1, as a hex colour. */
export function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return two(l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** The strongest hue of a few pixels (r, g, b, r, g, b, ...). A grey picture stays nearly grey. */
export function toneOf(rgb: ArrayLike<number>): Tone {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, s: 0 }));
  let n = 0;
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const [r, g, b] = [rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255];
    const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    n++;
    if (d < 0.04) continue;
    const h = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    const bin = bins[Math.floor(h / 15) % 24];
    bin.w += d;
    bin.s += d * (d / max);
  }
  const best = bins.reduce((a, x, i) => (x.w > bins[a].w ? i : a), 0);
  const w = bins[best].w;
  if (!n || w / n < 0.01) return { page: hslHex(25, 0.12, 0.1), panel: hslHex(25, 0.12, 0.18) };
  const hue = best * 15 + 7.5;
  const sat = Math.min(0.62, Math.max(0.2, (bins[best].s / w) * 0.8));
  // Blues and purples read darker than greens and yellows at one lightness.
  const l = hue > 40 && hue < 190 ? 0.105 : 0.135;
  return { page: hslHex(hue, sat, l), panel: hslHex(hue, sat * 0.85, l + 0.09) };
}

/** The colours a title paints the page with, as the style of a .screen. */
export const toned = (t: Tone | null | undefined) => (t ? ({ "--c": t.page, "--c2": t.panel } as Record<string, string>) : undefined);
