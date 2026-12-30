/** iPhone screens, in points, and their pixel ratio: iOS shows a still only when it fits exactly. */
export const SPLASHES = [
  { w: 440, h: 956, x: 3 }, { w: 402, h: 874, x: 3 }, { w: 420, h: 912, x: 3 }, { w: 430, h: 932, x: 3 }, { w: 393, h: 852, x: 3 },
  { w: 428, h: 926, x: 3 }, { w: 390, h: 844, x: 3 }, { w: 375, h: 812, x: 3 }, { w: 414, h: 896, x: 3 }, { w: 414, h: 896, x: 2 }, { w: 375, h: 667, x: 2 },
] as const;

export const startupImage = SPLASHES.map(({ w, h, x }) => ({
  url: `/splash/${w * x}x${h * x}.png`,
  media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${x}) and (orientation: portrait)`,
}));
