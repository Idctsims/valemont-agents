// The app's mark: a V made of two lit towers with the sun between them, over
// the same city as Goals. One drawing for the icon, the opening screen and
// the loader (scripts/gen-icons.mjs reads this file too). A 1024 square.

export type Box = { x: number; y: number; w: number; h: number; lit: boolean };

const TOP = 150;
const BOTTOM = 884;
/** Each arm's top edge and bottom edge, left to right. */
const ARMS = [
  [96, 376, 448, 512],
  [648, 928, 512, 576],
] as const;
const ROWS = 8;
const COLS = 3;

export const SUN = { x: 512, y: 372, r: 128 };
export const arms = ARMS.map(([a, b, c, d]) => `M${a} ${TOP}H${b}L${d} ${BOTTOM}H${c}Z`);

export const windows: Box[] = ARMS.flatMap(([a, b, c, d], arm) =>
  Array.from({ length: ROWS * COLS }, (_, i) => {
    const row = Math.floor(i / COLS);
    const t = (row + 0.55) / (ROWS + 1.2);
    const left = a + (c - a) * t;
    const wide = b + (d - b) * t - left;
    const w = wide * 0.19;
    return { x: left + wide * (0.2 + (i % COLS) * 0.3) - w / 2, y: TOP + (BOTTOM - TOP) * t, w, h: 40, lit: (i * 7 + arm * 5) % 11 > 3 };
  }),
);

/** The city along the bottom: x, width, height, in a box 390 wide and 200 high. */
export const CITY = { w: 390, h: 200 };
const TOWERS = [
  [0, 34, 92], [34, 30, 132], [64, 40, 74], [104, 32, 164], [136, 36, 104], [172, 34, 58], [206, 38, 122], [244, 26, 176], [270, 44, 86], [314, 34, 146], [348, 42, 100],
] as const;
export const city = TOWERS.map(([x, w, h]) => ({ x, y: CITY.h - h, w, h }));
export const cityWindows: Box[] = TOWERS.flatMap(([x, w, h], k) => {
  const across = Math.floor((w - 6) / 8);
  const gap = (w - across * 4) / (across + 1);
  return Array.from({ length: across * Math.floor((h - 12) / 12) }, (_, i) => ({
    x: x + gap + (i % across) * (4 + gap), y: CITY.h - h + 9 + Math.floor(i / across) * 12, w: 4, h: 6, lit: (i * 5 + k * 3) % 7 < 3,
  }));
});
