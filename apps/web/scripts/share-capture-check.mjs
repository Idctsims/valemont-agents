// Share picture timing check (Dec 7, "stuck on Making the picture"): the app's own captureCards,
// bundled from src, on the real /login page, with an off-screen stage holding LAZY images, in WebKit.
// Before the fix: ~30 s (a lazy image off-screen never loads). After: under a second.
// Run from apps/web with `pnpm build; pnpm exec next start -p 3111` up:
//   pnpm exec esbuild src/lib/betting/share-image.ts --bundle --format=iife --global-name=shareImage "--footer:js=window.shareImage=shareImage;" --outfile=<tmp>/share-image.js
//   node scripts/share-capture-check.mjs <tmp>/share-image.js
import { webkit } from "@playwright/test";
import { readFileSync } from "node:fs";
const bundle = readFileSync(process.argv[2], "utf8");
const b = await webkit.launch();
const p = await (await b.newContext({ ignoreHTTPSErrors: true })).newPage();
await p.goto("http://localhost:3111/login");
await p.evaluate(bundle);
await p.evaluate(() => {
  const d = document.createElement("div"); d.id = "s"; d.className = "share-stage flex flex-col gap-3 bg-bg p-4";
  d.innerHTML = `<p class="label-mono text-text-muted">Valemont parlays</p><article class="rounded-card border border-border bg-surface p-4">x2.42<img loading="lazy" src="/icons/badge-96.png" width="40" height="40"><img loading="lazy" style="display:none" src="/icons/badge-96.png?dark" width="40" height="40"></article>`;
  document.body.appendChild(d);
});
const t0 = Date.now();
const r = await Promise.race([
  p.evaluate(async () => (await window.shareImage.captureCards(document.getElementById("s"))).size),
  new Promise((res) => setTimeout(() => res("HUNG >45s"), 45000)),
]);
const ms = Date.now() - t0;
console.log(JSON.stringify({ size: r, ms, verdict: ms < 5000 ? "PASS" : "FAIL" }));
await b.close();
