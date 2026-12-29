import { expect, test } from "@playwright/test";

import { layOut, openPlaces, outfitFor, spotFor, wear } from "../src/lib/fitlab/board";
import { likeIt, lookName } from "@/lib/fitlab/design";
import { trimBox } from "../src/lib/fitlab/cutout";

// The closet's pure parts (the redesign, Dec 29).

const P = (id: number, slot: string, status = "owned") => ({ id, slot, status });
const RACK = [P(1, "head"), P(2, "head", "want"), P(3, "top"), P(4, "outer"), P(5, "bottom"), P(6, "shoes", "want"), P(7, "accessories"), P(8, "accessories"), P(9, "top")];

test("tonight's fit starts from owned pieces, one a part, and changes with the day", () => {
  const fit = outfitFor(RACK, 0);
  expect(fit).toHaveLength(4);
  expect(fit).not.toContain(2);
  expect(fit).not.toContain(6);
  expect(fit.includes(3)).not.toBe(outfitFor(RACK, 1).includes(3));
  expect(outfitFor([], 3)).toEqual([]);
});

test("putting a piece on replaces its part, taking it off leaves the rest, accessories add up", () => {
  expect(wear([1, 3, 5], RACK[8], RACK)).toEqual([1, 5, 9]);
  expect(wear([1, 3, 5], RACK[2], RACK)).toEqual([1, 5]);
  expect(wear([7], RACK[7], RACK)).toEqual([7, 8]);
});

test("a laid out fit stays on the table and moves the top aside for a layer", () => {
  const alone = layOut([P(3, "top")])[0];
  const both = layOut([P(3, "top"), P(4, "outer")]);
  expect(both[0].x).toBeLessThan(alone.x);
  for (const l of layOut(RACK)) {
    expect(l.x).toBeGreaterThanOrEqual(0);
    expect(l.y).toBeLessThanOrEqual(1000);
  }
  expect(new Set(layOut(RACK).map((l) => l.z)).size).toBe(RACK.length);
});

test("a cut is trimmed to the piece, and refused when the cut ate into it", () => {
  const w = 10;
  const d = new Uint8ClampedArray(w * w * 4);
  const fill = (x: number, y: number) => (d[(y * w + x) * 4 + 3] = 255);
  for (let y = 2; y < 8; y++) for (let x = 3; x < 7; x++) fill(x, y);
  expect(trimBox(d, w, w)).toEqual({ x: 3, y: 2, w: 4, h: 6 });
  expect(d[(4 * w + 4) * 4 + 3]).toBe(255);
  expect(d[(2 * w + 3) * 4 + 3]).toBe(110);
  const thin = new Uint8ClampedArray(w * w * 4);
  for (let i = 0; i < w; i++) thin[(i * w + i) * 4 + 3] = 255;
  expect(trimBox(thin, w, w)).toBeNull();
  expect(trimBox(new Uint8ClampedArray(w * w * 4), w, w)).toBeNull();
});

test("the bed offers a place for each part not on it, and a second top lies beside the first", () => {
  expect(openPlaces([]).map((p) => p.slot)).toEqual(["head", "top", "outer", "bottom", "shoes"]);
  expect(openPlaces(["top", "shoes", "accessories"]).map((p) => p.slot)).toEqual(["head", "outer", "bottom"]);
  const top = spotFor([], P(3, "top"));
  const second = spotFor([{ placed: top, slot: "top" }], P(9, "top"));
  expect([second.x, second.y]).not.toEqual([top.x, top.y]);
  expect(second.z).toBeGreaterThan(top.z);
  expect(spotFor([{ placed: top, slot: "top" }], P(4, "outer")).x).toBeLessThan(top.x);
  expect(top.cutout).toBe(true);
});

test("a look is named for what's in it, and finds the closet's own version", () => {
  const items = [
    { slot: "accessories", category: "silver ring" }, { slot: "bottom", category: "baggy jeans" },
    { slot: "top", category: "white t-shirt" }, { slot: "outer", category: "puffer vest" },
  ];
  expect(lookName(items)).toBe("Puffer vest and baggy jeans");
  expect(lookName([{ slot: null, category: "floor lamp" }])).toBe("Floor lamp");
  expect(lookName([])).toBe("Nothing found in this one");
  const p = (id: number, slot: string, category: string, status: string) => ({ id, slot, category, status, title: null });
  const pieces = [p(1, "bottom", "jean", "want"), p(2, "bottom", "straight leg jeans", "owned"), p(3, "bottom", "shorts", "owned")];
  expect(likeIt(items[1], pieces)?.id).toBe(2);
  expect(likeIt({ slot: "top", category: "jeans" }, pieces)).toBeNull();
  expect(likeIt({ slot: "bottom", category: "cargo pants" }, pieces)).toBeNull();
});
