import { expect, test } from "@playwright/test";

import { profileSchema } from "../src/lib/fitlab/profile";
import { SETUP, SIZE_FIELDS, feet, field, sizeText, stepped, type SizeDraft, type SizeKey } from "../src/lib/fitlab/size-fields";

// Your sizes: each question reads and writes the size profile it stands for.

test("the first-time answers alone make a profile the server accepts", () => {
  let p: SizeDraft = {};
  for (const k of SETUP.filter((x) => !field(x).optional)) {
    const f = field(k).input;
    p = field(k).set(p, f.kind === "num" ? f.start : f.kind === "pick" ? f.options[0].value : "x");
  }
  expect(profileSchema.safeParse(p).success).toBe(true);
});

test("every field writes what it reads, and only an optional one clears", () => {
  const base: SizeDraft = { height_in: 77, tops: { letter: "4XL", tall: true }, waist: 46, inseam: 34, shoe: { size: 14 } };
  for (const k of Object.keys(SIZE_FIELDS) as SizeKey[]) {
    const { input, get, set, optional } = field(k);
    const v = input.kind === "num" ? input.max : input.kind === "pick" ? input.options.at(-1)!.value : "note";
    const next = set(base, v);
    expect(get(next), k).toBe(v);
    expect(profileSchema.safeParse(next).success, k).toBe(true);
    if (optional) expect(get(set(next, undefined)), k).toBeUndefined();
  }
  expect(field("shoe").set({ ...base, shoe: { size: 14, width: "W" } }, 13).shoe).toEqual({ size: 13, width: "W" });
  expect(field("tops").set(base, "3XL").tops).toEqual({ letter: "3XL", tall: true });
});

test("how sizes read: 4XLT, 6′5″, a blank is null, steps stay in range", () => {
  const p: SizeDraft = { height_in: 77, tops: { letter: "4XL", tall: true }, shoe: { size: 11.5, width: "W" }, trouser_break: "none" };
  expect([sizeText(p, "tops"), sizeText(p, "height"), sizeText(p, "shoe"), sizeText(p, "width"), sizeText(p, "trouser_break"), sizeText(p, "hat")])
    .toEqual(["4XLT", "6′5″", "11.5", "Wide", "No break", null]);
  expect([feet(71.96), feet(70.5)]).toEqual(["6′0″", "5′10.5″"]);
  const n = { kind: "num" as const, min: 4, max: 22, step: 0.5, start: 11 };
  expect([stepped(n, 11, 1), stepped(n, 22, 1), stepped(n, 4, -1)]).toEqual([11.5, 22, 4]);
});
