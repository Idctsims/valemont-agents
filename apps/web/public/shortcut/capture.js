// Send to Valemont: the page capture (Fit Lab Phase 6.1; docs/fitlab_shortcut.md).
// Paste this whole file into the Shortcut's "Run JavaScript on Webpage" action.
// It runs in YOUR Safari, on the product page you shared, so a site that blocks
// servers (Cloudflare and Akamai, docs/fitlab_plan.md H2) still answers it.
//
// It reads, and returns as JSON through completion():
//   - every schema.org JSON-LD block on the page (Product / ProductGroup carry
//     the price and, on SKIMS and DXL, each size's availability);
//   - the Open Graph tags (title, image, price on some sites);
//   - on a Shopify store, /products/<handle>.js from the same page: every
//     variant with its own `available` flag;
//   - Ralph Lauren's availability map (sizes `orderable` per colour).
// Nothing is sent anywhere by this script; the Shortcut posts what it returns.
// Capped at ~200 KB so the inbox accepts it (db/096: 256 KB).
(async function () {
  var LIMIT = 200000;
  var out = { url: location.href, title: document.title, jsonld: [], og: {}, shopify: null, availability_map: null };
  try {
    var blocks = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < blocks.length && out.jsonld.length < 20; i++) {
      try { out.jsonld.push(JSON.parse(blocks[i].textContent || "")); } catch { /* a broken block is skipped */ }
    }
    var metas = document.querySelectorAll('meta[property^="og:"], meta[property^="product:"]');
    for (var j = 0; j < metas.length; j++) {
      var p = metas[j].getAttribute("property");
      if (p && !(p in out.og)) out.og[p] = (metas[j].getAttribute("content") || "").slice(0, 2000);
    }
    var map = document.querySelector('[class*="availability-map"], [id*="availability-map"]');
    if (map) {
      try { out.availability_map = JSON.parse(map.textContent || ""); } catch { /* not JSON */ }
    }
    var handle = location.pathname.match(/\/products\/([^\/?#]+)/);
    var shopify = !!(window.Shopify || window.ShopifyAnalytics || document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]'));
    if (handle && shopify) {
      try {
        var res = await fetch("/products/" + handle[1] + ".js", { credentials: "same-origin" });
        if (res.ok) {
          var prod = await res.json();
          out.shopify = {
            title: prod.title, vendor: prod.vendor, type: prod.type, price: prod.price, images: (prod.images || []).slice(0, 8),
            options: prod.options,
            variants: (prod.variants || []).slice(0, 100).map(function (v) {
              return { id: v.id, title: v.title, option1: v.option1, option2: v.option2, option3: v.option3, available: v.available, price: v.price };
            }),
          };
        }
      } catch { /* a headless store has no .js: JSON-LD still carries it */ }
    }
  } catch (e) {
    out.error = String(e).slice(0, 300);
  }
  var text = JSON.stringify(out);
  if (text.length > LIMIT) {
    out.jsonld = out.jsonld.filter(function (b) { return /Product/.test(JSON.stringify(b["@type"] || b["@graph"] || "")); });
    text = JSON.stringify(out);
    if (text.length > LIMIT) { out.jsonld = []; out.truncated = true; text = JSON.stringify(out); }
  }
  completion(text);
})();
