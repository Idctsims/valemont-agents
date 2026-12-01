import { expect, test } from "@playwright/test";

import { buildTotal, colourStrip, pinsFor, safeHex, sizeCells } from "../src/lib/fitlab/design";

// The Lookbook redesign (the approved mock, Dec 1): the pure parts.

test("colourStrip: each piece's share of the table by its drawn area, largest first, its hex or a neutral", () => {
  const strip = colourStrip(
    [{ piece_id: 1, w: 400 }, { piece_id: 2, w: 200 }, { piece_id: 3, w: 200 }],
    [{ pieceId: 1, hex: "#5b6b3a" }, { pieceId: 2, hex: "#EFE6D2" }, { pieceId: 3, hex: "red" }],
  );
  expect(strip.map((s) => s.pieceId)).toEqual([1, 2, 3]);
  expect(strip.map((s) => s.share)).toEqual([67, 17, 17]);
  expect(strip.map((s) => s.hex)).toEqual(["#5b6b3a", "#efe6d2", null]);
});

test("colourStrip: the same piece twice counts once, and an empty table is empty", () => {
  expect(colourStrip([{ piece_id: 1, w: 300 }, { piece_id: 1, w: 300 }], []).map((s) => s.share)).toEqual([100]);
  expect(colourStrip([], [])).toEqual([]);
});

test("safeHex: only #rrggbb, lowercased", () => {
  expect(safeHex("#A1B2C3")).toBe("#a1b2c3");
  expect(safeHex("#abc")).toBeNull();
  expect(safeHex("url(x)")).toBeNull();
  expect(safeHex(undefined)).toBeNull();
});

test("pinsFor: the centre of each box as a percentage, numbered in the order given", () => {
  expect(pinsFor([{ id: 7, box: [100, 200, 300, 600] }, { id: 9, box: [0, 0, 1000, 1000] }])).toEqual([
    { id: 7, n: 1, left: 20, top: 40 },
    { id: 9, n: 2, left: 50, top: 50 },
  ]);
});

test("buildTotal: one currency sums and counts the wants; mixed or missing prices give no total", () => {
  const p = (price: number | null, currency: string | null, status: string) => ({ price, currency, status });
  expect(buildTotal([p(168, "USD", "owned"), p(148, "USD", "want"), p(150, "USD", "want")]))
    .toEqual({ count: 3, total: 466, currency: "USD", toBuy: 2 });
  expect(buildTotal([p(168, "USD", "owned"), p(20, "GBP", "want")])).toEqual({ count: 2, total: null, currency: null, toBuy: 1 });
  expect(buildTotal([p(null, null, "owned")])).toEqual({ count: 1, total: null, currency: null, toBuy: 0 });
  expect(buildTotal([])).toEqual({ count: 0, total: null, currency: null, toBuy: 0 });
});

test("sizeCells: the tape band's cells from the size profile, optional ones only when filled", () => {
  expect(sizeCells({ height_in: 77, tops: { letter: "4XL", tall: true }, waist: 46, inseam: 34, shoe: { size: 14, width: "W" },
                     hat: "7 5/8", trouser_break: "full" })).toEqual([
    { value: "6′5″", label: "Height" }, { value: "4XLT", label: "Tops" }, { value: "46×34", label: "Waist × inseam" },
    { value: "14 W", label: "Shoes" }, { value: "7 5/8", label: "Hat" }, { value: "Full", label: "Trouser break" },
  ]);
  expect(sizeCells({ height_in: 70.5, tops: { letter: "XL", tall: false }, waist: 38, inseam: 32, shoe: { size: 11.5 } }).map((c) => c.value))
    .toEqual(["5′10.5″", "XL", "38×32", "11.5"]);
});

test("sizeCells: a height that rounds up to the next foot reads 6′0″, never 5′12″", () => {
  expect(sizeCells({ height_in: 71.96, tops: { letter: "XL", tall: false }, waist: 38, inseam: 32, shoe: { size: 11 } })[0].value)
    .toBe("6′0″");
});
