import { expect, test } from "@playwright/test";

import {
  combine,
  fromAvailabilityMap,
  fromJsonLd,
  fromOg,
  fromShopifyJs,
  isPinterest,
  looksBlocked,
  ogImage,
  robotsAllows,
  shopifyHandle,
} from "../src/lib/fitlab/ingest";
import { guessFromTitle, pieceFit, sizeFits } from "../src/lib/fitlab/match";
import type { SizeProfile } from "../src/lib/fitlab/profile";

// Fit Lab 6.2 (db/098): reading a product page and "in my size". Synthetic
// pages, authored here, shaped like the retailers probed Nov 30 / Dec 1
// (docs/fitlab_plan.md H2): SKIMS (Shopify + JSON-LD ProductGroup), DXL
// (JSON-LD with SizeSpecification), Ralph Lauren (an availability map).
// Logic only: no browser, no server, no network.

const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

const SKIMS = `<html><head><link rel="stylesheet" href="https://cdn.shopify.com/x.css">
<meta property="og:title" content="Cotton boxer brief 5-pack"><meta property="og:image" content="//cdn.skims.test/og.jpg">
${ld({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Cotton Boxer Brief 5-Pack", brand: { "@type": "Brand", name: "SKIMS" },
  hasVariant: [
    { "@type": "Product", size: "XL", image: "https://cdn.skims.test/1.jpg", offers: { "@type": "Offer", price: "54.60", priceCurrency: "USD", availability: "https://schema.org/OutOfStock" } },
    { "@type": "Product", size: "4X", offers: { "@type": "Offer", price: "54.60", priceCurrency: "USD", availability: "https://schema.org/InStock" } }] })}
</head></html>`;

const DXL = `<html><head>${ld({ "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, {
  "@type": "ProductGroup", name: "Buckle Clogs", brand: "Nautica", color: "Sage", image: ["/img/a.jpg", "/img/b.jpg"],
  hasVariant: [
    { "@type": "Product", size: { "@type": "SizeSpecification", name: "13" }, offers: { price: "42.00", priceCurrency: "USD", availability: "InStock" } },
    { "@type": "Product", size: { "@type": "SizeSpecification", name: "14" }, offers: { price: "42.00", priceCurrency: "USD", availability: "OutOfStock" } }] }] })}</head></html>`;

const RL = `<html><head><meta property="og:title" content="Big Fit Cotton Twill Pant">
<meta property="og:image" content="https://rl.test/p.jpg"><meta property="product:price:amount" content="98.50">
<meta property="product:price:currency" content="usd"></head><body>
<div class="pdp-availability-map" hidden>{&quot;attributes&quot;:{&quot;primarysize&quot;:[{&quot;value&quot;:&quot;44&quot;,&quot;orderable&quot;:true},{&quot;value&quot;:&quot;46&quot;,&quot;orderable&quot;:false}]}}</div>
</body></html>`;

test.describe("reading a product page", () => {
  test("JSON-LD ProductGroup: title, brand, price, currency, images, sizes in stock", () => {
    const r = fromJsonLd(SKIMS, "https://skims.com/products/boxer")!;
    expect([r.title, r.brand, r.price, r.currency]).toEqual(["Cotton Boxer Brief 5-Pack", "SKIMS", 54.6, "USD"]);
    expect(r.images).toEqual(["https://cdn.skims.test/1.jpg"]);
    expect(r.sizes).toEqual([{ label: "XL", available: false }, { label: "4X", available: true }]);
  });

  test("schema.org SizeSpecification sizes and an @graph (DXL)", () => {
    const r = fromJsonLd(DXL, "https://www.dxl.com/p/clogs")!;
    expect([r.title, r.brand, r.color, r.price]).toEqual(["Buckle Clogs", "Nautica", "Sage", 42]);
    expect(r.images).toEqual(["https://www.dxl.com/img/a.jpg", "https://www.dxl.com/img/b.jpg"]);
    expect(r.sizes).toEqual([{ label: "13", available: true }, { label: "14", available: false }]);
  });

  test("Shopify .js: every variant, a size available if any colourway is", () => {
    expect(shopifyHandle("https://skims.com/products/boxer-5", SKIMS)).toBe("boxer-5");
    expect(shopifyHandle("https://www.dxl.com/p/clogs", DXL)).toBeNull();
    const r = fromShopifyJs({ title: "Hoodie", vendor: "X", price: 9800, images: ["//cdn.test/h.jpg"], options: ["Color", "Size"],
      variants: [{ option1: "Black", option2: "4XL", available: false }, { option1: "Bone", option2: "4XL", available: true },
                 { option1: "Black", option2: "5XL", available: false }] }, "https://x.test/products/h")!;
    expect([r.title, r.brand, r.price, r.images]).toEqual(["Hoodie", "X", 98, ["https://cdn.test/h.jpg"]]);
    expect(r.sizes).toEqual([{ label: "4XL", available: true }, { label: "5XL", available: false }]);
  });

  test("Ralph Lauren: Open Graph for the product, the availability map for sizes", () => {
    expect(fromAvailabilityMap(RL)).toEqual([{ label: "44", available: true }, { label: "46", available: false }]);
    const best = combine([{ step: "shopify", read: null }, { step: "jsonld", read: fromJsonLd(RL, "https://rl.test/x") },
                          { step: "og", read: fromOg(RL, "https://rl.test/x") }], fromAvailabilityMap(RL))!;
    expect(best.step).toBe("availability_map");
    expect([best.read.title, best.read.price, best.read.currency, best.read.sizes.length]).toEqual(["Big Fit Cotton Twill Pant", 98.5, "USD", 2]);
  });

  test("the first rung with a product wins; later rungs only fill gaps", () => {
    const best = combine([{ step: "jsonld", read: fromJsonLd(SKIMS, "https://skims.com/products/b") },
                          { step: "og", read: fromOg(SKIMS, "https://skims.com/products/b") }], [])!;
    expect(best.step).toBe("jsonld");
    expect(best.read.title).toBe("Cotton Boxer Brief 5-Pack");
    expect(combine([{ step: "jsonld", read: null }], [])).toBeNull();
  });

  test("blocked: a block status or a challenge page, and nothing is guessed", () => {
    expect(looksBlocked(403, "")).toBe(true);
    expect(looksBlocked(200, "<html><title>Just a moment...</title><script src=/cdn-cgi/challenge-platform/x>")).toBe(true);
    expect(looksBlocked(200, SKIMS)).toBe(false);
  });

  test("robots.txt: a disallowed path is never fetched; longest match wins", () => {
    const robots = "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /checkout\nDisallow: /p/\nAllow: /p/public\n";
    expect(robotsAllows(robots, "/products/x")).toBe(true);
    expect(robotsAllows(robots, "/checkout/1")).toBe(false);
    expect(robotsAllows(robots, "/p/clogs")).toBe(false);
    expect(robotsAllows(robots, "/p/public-thing")).toBe(true);
    expect(robotsAllows("", "/anything")).toBe(true);
  });

  test("Pinterest links and a pin's image", () => {
    for (const u of ["https://www.pinterest.com/pin/1/", "https://pin.it/abc", "https://pinterest.co.uk/pin/2/"]) expect(isPinterest(u)).toBe(true);
    for (const u of ["https://notpinterest.com/pin/1", "https://www.dxl.com/p/x", "nope"]) expect(isPinterest(u)).toBe(false);
    expect(ogImage('<meta content="https://i.pinimg.com/736x/b7.jpg" property="og:image"/>', "https://www.pinterest.com/pin/1/"))
      .toBe("https://i.pinimg.com/736x/b7.jpg");
  });
});

const PROFILE: SizeProfile = {
  height_in: 77, tops: { letter: "4XL", tall: true }, waist: 46, inseam: 34, shoe: { size: 14, width: "2E" }, hat: "7 3/8",
  brands: [{ brand: "Ralph Lauren", size: "4XB" }],
} as SizeProfile;

test.describe("in my size", () => {
  test("tops: letter and tall must both match", () => {
    expect(sizeFits("4XLT", PROFILE, "top", null)).toBe("in");
    expect(sizeFits("4XL", PROFILE, "top", null)).toBe("out");
    expect(sizeFits("5XLT", PROFILE, "outer", null)).toBe("out");
    expect(sizeFits("Regular", PROFILE, "top", null)).toBe("unknown");
    expect(sizeFits("4XB", PROFILE, "top", null)).toBe("unknown");
  });

  test("a brand override wins", () => {
    expect(sizeFits("4XB", PROFILE, "top", "Ralph Lauren")).toBe("in");
    expect(sizeFits("4XLT", PROFILE, "top", "ralph lauren")).toBe("out");
  });

  test("bottoms, shoes and hats", () => {
    expect(sizeFits("46x34", PROFILE, "bottom", null)).toBe("in");
    expect(sizeFits("46", PROFILE, "bottom", null)).toBe("unknown");
    expect(sizeFits("44x34", PROFILE, "bottom", null)).toBe("out");
    expect(sizeFits("14 2E", PROFILE, "shoes", null)).toBe("in");
    expect(sizeFits("14", PROFILE, "shoes", null)).toBe("unknown");
    expect(sizeFits("13 2E", PROFILE, "shoes", null)).toBe("out");
    expect(sizeFits("7⅜", PROFILE, "head", null)).toBe("in");
    expect(sizeFits("One size", PROFILE, "accessories", null)).toBe("unknown");
    expect(sizeFits("4XLT", null, "top", null)).toBe("unknown");
  });

  test("a piece: in if a size in stock fits, out if every size was read and none does", () => {
    expect(pieceFit([{ label: "3XLT", available: true }, { label: "4XLT", available: true }], PROFILE, "top", null))
      .toEqual({ fit: "in", size: "4XLT" });
    expect(pieceFit([{ label: "4XLT", available: false }], PROFILE, "top", null)).toEqual({ fit: "out", size: "4XLT (sold out)" });
    expect(pieceFit([{ label: "2XL", available: true }, { label: "3XL", available: true }], PROFILE, "top", null)).toEqual({ fit: "out", size: null });
    expect(pieceFit([{ label: "2XL", available: true }, { label: "Big", available: true }], PROFILE, "top", null)).toEqual({ fit: "unknown", size: null });
    expect(pieceFit([], PROFILE, "top", null)).toEqual({ fit: "unknown", size: null });
  });

  test("a link's title suggests a slot; the owner confirms it", () => {
    expect(guessFromTitle("Heavyweight Chore Coat - Olive")).toEqual({ slot: "outer", kind: "clothing", category: "coat" });
    expect(guessFromTitle("Nautica Buckle Clogs")).toEqual({ slot: "shoes", kind: "footwear", category: "clogs" });
    expect(guessFromTitle("Cotton Boxer Brief 5-Pack")?.slot).toBe("bottom");
    expect(guessFromTitle("Mystery Item")).toBeNull();
  });
});
