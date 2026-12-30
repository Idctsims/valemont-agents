// Generates the app icons and the iPhone opening stills: a V made of two lit
// towers with the sun between them, over dusk (src/lib/brand/mark.ts, the
// same drawing the opening screen and the loader move). Colours come from
// src/styles/tokens.css; nothing is restated here.
//
// Renders with Playwright's Chromium (already a dev dependency). Outputs are
// committed; rerun after a token or design change:   pnpm gen:icons
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";
import sharp from "sharp";

import { CITY, SUN, arms, city, windows } from "../src/lib/brand/mark.ts";
import { SPLASHES } from "../src/lib/brand/splashes.ts";

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const css = readFileSync(root("src/styles/tokens.css"), "utf8");
const token = (name) => {
  const hex = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
  if (!hex) throw new Error(`tokens.css has no --${name}`);
  return hex;
};
const sky = `linear-gradient(${token("sky-dusk-1")}, ${token("city-rose")} 60%, ${token("sky-sunset-2")})`;
const ground = token("city-ground");
const lit = token("sky-lit");
const sun = token("sky-sun");

const rects = (list, fill, rx = 0) => list.map((b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${rx}" fill="${fill}"/>`).join("");

/** awake: the sun up and the windows on. */
const mark = (awake, colour = ground) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="100%" height="100%" style="display:block">
  ${awake ? `<radialGradient id="g"><stop offset=".3" stop-color="${lit}" stop-opacity=".7"/><stop offset="1" stop-color="${lit}" stop-opacity="0"/></radialGradient>
  <circle cx="${SUN.x}" cy="${SUN.y}" r="${SUN.r * 2.6}" fill="url(#g)"/><circle cx="${SUN.x}" cy="${SUN.y}" r="${SUN.r}" fill="${sun}"/>` : ""}
  ${arms.map((d) => `<path d="${d}" fill="${colour}"/>`).join("")}${awake ? rects(windows.filter((b) => b.lit), lit, 4) : ""}</svg>`;

const page = (body, bg) => `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden;background:${bg}}</style>${body}`;
const icon = (inset) => page(`<div style="position:absolute;inset:${inset * 100}%">${mark(true)}</div>`, sky);
// Android's status-bar badge: the V alone, white on nothing.
const badge = page(mark(false, "white"), "transparent");
/** The opening screen's first frame (styles/pages/brand.css): dark towers, no sun yet. */
const still = page(`<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
  <div style="width:11rem;height:11rem;margin-top:-9rem">${mark(false)}</div><div style="margin-top:1.25rem;height:2.75rem"></div></div>
  <svg viewBox="0 0 ${CITY.w} ${CITY.h}" preserveAspectRatio="xMidYMax slice" style="position:absolute;left:0;bottom:0;width:100%;height:12.5rem">${rects(city.map((t) => ({ ...t, w: t.w + 0.5 })), ground)}</svg>`, sky);

const OUT = [
  { file: "public/icons/icon-192.png", w: 192, html: icon(0.02) },
  { file: "public/icons/icon-512.png", w: 512, html: icon(0.02) },
  // Android crops this one to a circle: the V stays inside the safe zone.
  { file: "public/icons/maskable-512.png", w: 512, html: icon(0.14) },
  { file: "public/icons/badge-96.png", w: 96, html: badge, clear: true },
  // Next file conventions: <link rel="apple-touch-icon"> and <link rel="icon">.
  { file: "src/app/apple-icon.png", w: 180, html: icon(0.02) },
  { file: "src/app/icon.png", w: 48, html: icon(0) },
  ...SPLASHES.map(({ w, h, x }) => ({ file: `public/splash/${w * x}x${h * x}.png`, w, h, x, html: still, small: true })),
];

const browser = await chromium.launch();
try {
  mkdirSync(root("public/icons"), { recursive: true });
  mkdirSync(root("public/splash"), { recursive: true });
  await Promise.all(OUT.map(async ({ file, w, h = w, x = 1, html, clear = false, small = false }) => {
    const tab = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: x });
    await tab.setContent(html);
    const png = await tab.screenshot({ omitBackground: clear });
    writeFileSync(root(file), small ? await sharp(png).png({ palette: true, colours: 256, dither: 1 }).toBuffer() : png);
    await tab.close();
    console.log(`${file}  ${w * x}x${h * x}`);
  }));
} finally {
  await browser.close();
}
