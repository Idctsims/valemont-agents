import { expect, test } from "@playwright/test";

import { finishedWith, heading, isLight, lineHex, partOf, roomierBox, uniformLines, uniformPicks, type WornItem } from "../src/lib/fitlab/uniform";

// Your uniform: Style DNA split head to toe.

const W = (id: number, look: number, category: string, slot: string, box: WornItem["box"], color: string | null = null): WornItem => ({ id, look, category, slot, box, color });

test("partOf: a piece's place on the body; a short vest is not shorts, a chain is nowhere", () => {
  expect(["baseball cap", "white waffle thermal", "oversized polo or plaid shirt", "baggy faded blue jeans", "tan work or shearling boots", "short puffer vest", "wallet chain"].map(partOf))
    .toEqual(["head", "under", "over", "legs", "feet", "over", null]);
});

test("uniformLines: two pieces a part at most, head to toe, parts with nothing left out", () => {
  expect(uniformLines(["baggy blue jeans", "white tee", "white thermal", "graphic tee", "suede sneakers"])).toEqual([
    { part: "under", line: "White tee, or white thermal" }, { part: "legs", line: "Baggy blue jeans" }, { part: "feet", line: "Suede sneakers" },
  ]);
});

test("uniformPicks: closest to the line first, then another look's photo; accessories never", () => {
  const lines = [{ part: "head" as const, line: "Baseball cap" }, { part: "legs" as const, line: "Baggy faded blue jeans" }];
  const picks = uniformPicks(lines, [
    W(1, 50, "baseball cap", "head", [300, 100, 500, 200]), W(2, 50, "baggy jeans", "bottom", [300, 500, 700, 900], "faded blue"),
    W(3, 51, "baggy jeans", "bottom", [300, 500, 700, 900], "faded blue"), W(4, 52, "shoe charm", "accessories", [0, 0, 1000, 1000]),
  ]);
  expect(picks.head?.id).toBe(1);
  expect(picks.legs?.id).toBe(3);
  expect(picks.feet).toBeUndefined();
});

test("finishedWith: counted once a look, most worn first", () => {
  const a = (id: number, look: number, c: string) => W(id, look, c, "accessories", [0, 0, 10, 10]);
  expect(finishedWith([a(1, 1, "silver ring"), a(2, 1, "silver ring"), a(3, 1, "wristwatch"), a(4, 2, "bracelet watch")])).toBe("A watch, bracelets and rings.");
  expect(finishedWith([a(1, 1, "wallet chain")])).toBe("A wallet chain.");
  expect(finishedWith([])).toBeNull();
});

test("heading and lineHex read only what is there", () => {
  expect(heading("Loose. And you're moving toward relaxed straight-leg Levi's in light wash.")).toBe("Relaxed straight-leg Levi's in light wash");
  expect(heading("Loose and warm.")).toBeNull();
  const pal = [{ name: "White", hex: "w" }, { name: "Tan", hex: "t" }];
  expect(lineHex("Tan work boots", pal, 0)).toBe("t");
  expect(lineHex("Baseball cap", pal, 2)).toBe("w");
  expect(lineHex("Baseball cap", [], 2)).toBeNull();
});

test("roomierBox: taller evenly, never past the photo; isLight picks dark words", () => {
  expect(roomierBox([300, 100, 500, 200], 1000, 1000)).toEqual([300, 10, 500, 290]);
  expect(roomierBox([300, 880, 600, 990], 1000, 1000)).toEqual([300, 870, 600, 1000]);
  expect(roomierBox([300, 100, 500, 900], 1000, 1000)).toEqual([300, 100, 500, 900]);
  expect([isLight("#f4f4f0"), isLight("#1a1a1a")]).toEqual([true, false]);
});
