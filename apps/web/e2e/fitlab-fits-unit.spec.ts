import { expect, test } from "@playwright/test";

import { containIn, nextSpot, parseOccasions, place } from "../src/lib/fitlab/board";
import { cutoutUsable, floodRemove, groundColour } from "../src/lib/fitlab/cutout";
import {
  FLOOR,
  bigAndTall,
  cacheInput,
  normalizeLens,
  normalizeShopping,
  quotaRefusal,
  readAccount,
  shoppingQuery,
} from "../src/lib/fitlab/finder";
import type { SizeProfile } from "../src/lib/fitlab/profile";

// Fit Lab 6.3 (the board, the cutout) and 6.4 (the finder): the pure parts.

function picture(w: number, h: number, ground: [number, number, number], draw: (x: number, y: number) => [number, number, number] | null) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = draw(x, y) ?? ground;
    d.set([...c, 255], (y * w + x) * 4);
  }
  return d;
}
const alpha = (d: Uint8ClampedArray, w: number, x: number, y: number) => d[(y * w + x) * 4 + 3];

test.describe("the flood-fill cutout", () => {
  test("clears a plain ground around a piece and keeps the piece", () => {
    const d = picture(40, 40, [250, 250, 248], (x, y) => (x >= 10 && x < 30 && y >= 10 && y < 30 ? [20, 30, 120] : null));
    const share = floodRemove(d, 40, 40);
    expect(share).toBeCloseTo((1600 - 400) / 1600, 5);
    expect(cutoutUsable(share)).toBe(true);
    expect(alpha(d, 40, 0, 0)).toBe(0);
    expect(alpha(d, 40, 20, 20)).toBe(255);
  });

  test("keeps a ground-coloured area the ground can't reach (inside the piece)", () => {
    const d = picture(40, 40, [255, 255, 255], (x, y) => {
      if (x >= 15 && x < 25 && y >= 15 && y < 25) return [255, 255, 255]; // a white logo inside
      return x >= 10 && x < 30 && y >= 10 && y < 30 ? [0, 0, 0] : null;
    });
    floodRemove(d, 40, 40);
    expect(alpha(d, 40, 20, 20)).toBe(255);
  });

  test("leaves a busy photo alone: corners that disagree mean no plain ground", () => {
    const d = picture(20, 20, [255, 255, 255], (x, y) => (x === 19 && y === 19 ? [0, 0, 0] : null));
    expect(groundColour(d, 20, 20)).toBeNull();
    expect(floodRemove(d, 20, 20)).toBe(0);
  });

  test("a picture that is all ground is not a usable cutout", () => {
    const d = picture(10, 10, [240, 240, 240], () => null);
    expect(cutoutUsable(floodRemove(d, 10, 10))).toBe(false);
  });
});

test.describe("the board", () => {
  test("place clamps to the table and wraps a turn", () => {
    expect(place({ piece_id: 1, x: -5, y: 1200, w: 5, rot: 200, z: 150, cutout: false }))
      .toEqual({ piece_id: 1, x: 0, y: 1000, w: 20, rot: -160, z: 99, cutout: false });
    expect(place({ piece_id: 1, x: 500, y: 500, w: 300, rot: -190, z: 0, cutout: true }).rot).toBe(170);
  });

  test("new pieces are staggered and land on top", () => {
    const a = nextSpot([], 1);
    const b = nextSpot([a], 2);
    expect([a.x, a.y]).not.toEqual([b.x, b.y]);
    expect(b.z).toBeGreaterThan(a.z);
  });

  test("occasions: trimmed, deduplicated, at most 6 of at most 30 characters", () => {
    expect(parseOccasions(" work, date night,work,, ")).toEqual(["work", "date night"]);
    expect(parseOccasions("a,b,c,d,e,f,g")).toHaveLength(6);
    expect(parseOccasions("x".repeat(40))[0]).toHaveLength(30);
  });
});

const profile = (letter: SizeProfile["tops"]["letter"], tall: boolean) =>
  ({ height_in: 77, tops: { letter, tall }, waist: 44, inseam: 34, shoe: { size: 13 } }) as SizeProfile;

test.describe("the finder", () => {
  test("Lens visual matches normalize, dropping rows without a title or a web link", () => {
    const hits = normalizeLens({
      visual_matches: [
        { title: "Buckle clog", link: "https://shop.example/clog", source: "Shop", thumbnail: "https://serpapi.com/t.jpg",
          price: { value: "$42.00*", extracted_value: 42, currency: "$" } },
        { title: "No link" },
        { title: "Bad link", link: "javascript:alert(1)" },
      ],
    });
    expect(hits).toEqual([{ title: "Buckle clog", link: "https://shop.example/clog", source: "Shop",
                            thumbnail: "https://serpapi.com/t.jpg", price: 42, currency: "USD", priceText: "$42.00*" }]);
    expect(normalizeLens({})).toEqual([]);
  });

  test("Shopping results normalize, the link falling back to product_link", () => {
    const hits = normalizeShopping({
      shopping_results: [{ title: "Navy chore coat", product_link: "https://google.example/p/1", source: "DXL",
                           price: "£80.00", extracted_price: 80, thumbnail: "https://encrypted-tbn0.gstatic.com/x" }],
    });
    expect(hits[0]).toMatchObject({ link: "https://google.example/p/1", price: 80, currency: "GBP" });
  });

  test("the Shopping query adds big and tall only when the profile says so", () => {
    const item = { category: "chore coat", brand_guess: "Carhartt", attributes: { color: "navy", material: "canvas" } };
    expect(shoppingQuery(item, profile("XL", false))).toBe("Carhartt navy canvas chore coat");
    expect(shoppingQuery(item, profile("XL", true))).toBe("Carhartt navy canvas chore coat big and tall");
    expect(shoppingQuery(item, profile("4XL", false))).toContain("big and tall");
    expect(shoppingQuery(item, null)).toBe("Carhartt navy canvas chore coat");
    expect(bigAndTall(null)).toBe(false);
  });

  test("the cache keys: exact on the item and its box, similar on the query", () => {
    expect(cacheInput("exact", 7, [1, 2, 3, 4], null)).toBe("v1|exact|7|1,2,3,4");
    expect(cacheInput("exact", 7, [1, 2, 3, 5], null)).not.toBe(cacheInput("exact", 7, [1, 2, 3, 4], null));
    expect(cacheInput("similar", 7, null, "Navy Coat")).toBe(cacheInput("similar", 9, [0, 0, 1, 1], "navy coat"));
  });

  test("the quota: refused at the floor, and when the count can't be read", () => {
    expect(readAccount({ total_searches_left: 180, this_month_usage: 70 })).toEqual({ left: 180, used: 70 });
    expect(readAccount({ plan_searches_left: 12 })).toEqual({ left: 12, used: null });
    expect(quotaRefusal(FLOOR + 1)).toBeNull();
    expect(quotaRefusal(FLOOR)).toContain("stops at 25");
    expect(quotaRefusal(null)).toContain("won't search");
  });
});

test("the side-by-side export contains the inspo in its panel, centred (db/107)", () => {
  // A tall phone screenshot in a 4:5 panel: full height, centred across.
  expect(containIn(724, 1568, 1200, 1500)).toEqual({ x: (1200 - 724 * (1500 / 1568)) / 2, y: 0, w: 724 * (1500 / 1568), h: 1500 });
  // A wide image: full width, centred down.
  expect(containIn(2000, 1000, 1200, 1500)).toEqual({ x: 0, y: 450, w: 1200, h: 600 });
  // Exactly the panel's shape fills it; a broken image draws nothing.
  expect(containIn(800, 1000, 1200, 1500)).toEqual({ x: 0, y: 0, w: 1200, h: 1500 });
  expect(containIn(0, 0, 1200, 1500)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
});