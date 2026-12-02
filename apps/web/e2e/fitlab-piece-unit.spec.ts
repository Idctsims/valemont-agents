import { expect, test } from "@playwright/test";

import { detailsPatch, fromUpload } from "../src/lib/fitlab/piece-edit";

// A piece already on the Rack (owner, Dec 1): editing its details, and what a
// screenshot added to it can give it.

test("detailsPatch: trimmed, empty optional fields cleared, the category required, lengths held", () => {
  expect(detailsPatch({ title: "  Chore coat ", brand: "", color: " olive ", category: "coat" }))
    .toEqual({ title: "Chore coat", brand: null, color: "olive", category: "coat" });
  expect(detailsPatch({ title: "x".repeat(250) })).toEqual({ title: "x".repeat(200) });
  expect(() => detailsPatch({ category: "  " })).toThrow("what it is");
  expect(detailsPatch({})).toEqual({});
});

test("fromUpload: a product page gives its price and sizes and its photo crop; a plain screenshot only a photo", () => {
  const page = { title: "Coat", brand: null, price: 168, currency: "USD", color: null,
                 sizes: [{ label: "3XLT", available: true }], photo_box: [100, 120, 900, 700], item_index: 0 };
  expect(fromUpload(page)).toEqual({ details: true, crop: [100, 120, 900, 700] });
  expect(fromUpload({ ...page, price: null, sizes: [], photo_box: null })).toEqual({ details: false, crop: null });
  expect(fromUpload({ ...page, price: 168, currency: null, sizes: [] })).toEqual({ details: false, crop: [100, 120, 900, 700] });
  expect(fromUpload(null)).toEqual({ details: false, crop: null });
});
