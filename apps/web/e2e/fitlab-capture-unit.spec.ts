import { readFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, expect, test, type Browser } from "@playwright/test";

// The Shortcut's page capture (public/shortcut/capture.js; docs/fitlab_shortcut.md),
// run in a real Chromium against synthetic pages shaped like the three
// retailers probed on 2026-11-30 (docs/fitlab_plan.md H2): a Shopify store
// (SKIMS: JSON-LD ProductGroup with per-size availability, plus the .js
// endpoint), DXL (JSON-LD with schema.org SizeSpecification sizes) and Ralph
// Lauren (no Product JSON-LD; an availability map). Every request is served by
// page.route: no network, no web server. The pages are authored here, not
// copied from the retailers.

const CAPTURE = readFileSync(join(__dirname, "..", "public", "shortcut", "capture.js"), "utf8");

const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

const SKIMS = `<!doctype html><html><head><title>Boxer brief 5-pack</title>
<meta property="og:title" content="Cotton boxer brief 5-pack"><meta property="og:image" content="https://cdn.test/a.jpg">
<link rel="stylesheet" href="https://cdn.shopify.com/x.css">
${ld({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Cotton boxer brief 5-pack", hasVariant: [
  { "@type": "Product", size: "XL", offers: { "@type": "Offer", price: 54.6, availability: "https://schema.org/OutOfStock" } },
  { "@type": "Product", size: "4X", offers: { "@type": "Offer", price: 54.6, availability: "https://schema.org/InStock" } }] })}
<script type="application/ld+json">{ broken json </script></head><body></body></html>`;

const SHOPIFY_JS = { title: "Cotton boxer brief 5-pack", vendor: "SKIMS", type: "Underwear", price: 5460, images: ["//cdn/a.jpg"],
  options: ["Size"], variants: [{ id: 1, title: "XL", option1: "XL", available: false, price: 5460 },
    { id: 2, title: "4X", option1: "4X", available: true, price: 5460 }] };

const DXL = `<!doctype html><html><head><title>Buckle clogs</title>
${ld({ "@context": "https://schema.org", "@type": "ProductGroup", name: "Buckle Clogs", hasVariant: [
  { "@type": "Product", size: { "@type": "SizeSpecification", name: "13", sizeSystem: "https://schema.org/WearableSizeSystemUS" },
    offers: { "@type": "Offer", price: "42.00", availability: "https://schema.org/InStock" } }] })}
</head><body></body></html>`;

const RL = `<!doctype html><html><head><title>Big fit twill pant</title>
<meta property="og:title" content="Big Fit Cotton Twill Pant"></head><body>
<div class="pdp-availability-map" hidden aria-hidden="true">${JSON.stringify({ selected: { colorname: "Cruise Olive" },
  attributes: { colorname: [{ id: "Camel", value: "Camel", orderable: false }],
                primarysize: [{ id: "44", value: "44", orderable: true }, { id: "46", value: "46", orderable: false }] } })}</div>
</body></html>`;

let browser: Browser;
test.beforeAll(async () => { browser = await chromium.launch(); });
test.afterAll(async () => { await browser.close(); });

async function capture(url: string, html: string, routes: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const u = route.request().url();
    if (u === url) return route.fulfill({ contentType: "text/html", body: html });
    for (const [path, body] of Object.entries(routes)) {
      if (u.endsWith(path)) return route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(url);
  const text = await page.evaluate(
    (src) => new Promise<string>((resolve) => {
      (window as unknown as { completion: (v: string) => void }).completion = resolve;
      new Function(src)();
    }),
    CAPTURE,
  );
  await page.close();
  expect(text.length).toBeLessThanOrEqual(200_000);
  return JSON.parse(text);
}

test("a Shopify store: JSON-LD sizes, Open Graph and every variant's availability", async () => {
  const out = await capture("https://skims.test/products/boxer-5-pack", SKIMS, { "/products/boxer-5-pack.js": SHOPIFY_JS });
  expect(out.url).toBe("https://skims.test/products/boxer-5-pack");
  expect((out.jsonld as unknown[]).length).toBe(1); // the broken block is skipped, not fatal
  expect((out.og as Record<string, string>)["og:title"]).toBe("Cotton boxer brief 5-pack");
  const shopify = out.shopify as { variants: { title: string; available: boolean }[] };
  expect(shopify.variants.map((v) => [v.title, v.available])).toEqual([["XL", false], ["4X", true]]);
});

test("DXL: a ProductGroup whose sizes are SizeSpecification objects", async () => {
  const out = await capture("https://www.dxl.test/p/buckle-clogs-f3302", DXL);
  const group = (out.jsonld as { hasVariant: { size: { name: string } }[] }[])[0];
  expect(group.hasVariant[0].size.name).toBe("13");
  expect(out.shopify).toBeNull();
});

test("Ralph Lauren: the availability map, sizes orderable per colour", async () => {
  const out = await capture("https://www.ralphlauren.test/men-big/twill-pant/100.html", RL);
  const map = out.availability_map as { attributes: { primarysize: { value: string; orderable: boolean }[] } };
  expect(map.attributes.primarysize.map((s) => [s.value, s.orderable])).toEqual([["44", true], ["46", false]]);
  expect(out.jsonld).toEqual([]);
});
