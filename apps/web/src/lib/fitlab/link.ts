import "server-only";

import { Output, generateText } from "ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { checkBudget, recordUsage } from "@/lib/ai/budget";
import { languageModel, usageOf } from "@/lib/ai/claude";
import { mockAllowed } from "@/lib/ai/policy";

import {
  EMPTY,
  combine,
  fromAvailabilityMap,
  fromJsonLd,
  fromOg,
  fromShopifyJs,
  looksBlocked,
  ogImage,
  robotsAllows,
  shopifyHandle,
  type ProductRead,
} from "./ingest";

// Fetching a product page from the web app, under the owner's own session
// (owner, Dec 1, Q1: no key on Railway). The pure reading is in ingest.ts;
// this file only fetches, honours robots.txt, and, as the last resort, asks
// Haiku to read the page's text (budgeted, logged to ai_usage; skipped in the
// e2e mock mode).

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const PAGE_TIMEOUT_MS = 10_000;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_IMAGES = 4;
const FALLBACK_MODEL = "claude-haiku-5-5";

async function get(url: string, accept: string): Promise<{ status: number; body: Uint8Array; type: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "en-US,en;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      cache: "no-store",
    });
    const buf = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, body: buf.length > MAX_PAGE_BYTES ? buf.slice(0, MAX_PAGE_BYTES) : buf, type: res.headers.get("content-type") ?? "" };
  } catch {
    return null;
  }
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** Read a product link. Never throws: a page that can't be read says so in `note`. */
export async function readProduct(url: string, supabase: SupabaseClient, ownerId: string): Promise<ProductRead> {
  const u = new URL(url);
  const robots = await get(`${u.origin}/robots.txt`, "text/plain");
  if (robots && robots.status === 200 && !robotsAllows(text(robots.body), u.pathname)) {
    return { ...EMPTY, step: "blocked", httpStatus: null, note: "This site's robots.txt asks not to be read. Add a screenshot instead." };
  }
  const page = await get(url, "text/html,application/xhtml+xml");
  if (!page) return { ...EMPTY, step: "blocked", httpStatus: null, note: "The site didn't answer. Add a screenshot instead." };
  const html = text(page.body);
  if (looksBlocked(page.status, html) || page.status >= 400) {
    return { ...EMPTY, step: "blocked", httpStatus: page.status, note: "This site blocks servers. Add a screenshot of the page instead." };
  }

  let shopify = null;
  const handle = shopifyHandle(url, html);
  if (handle) {
    const js = await get(`${u.origin}/products/${handle}.js`, "application/json");
    if (js && js.status === 200) {
      try {
        shopify = fromShopifyJs(JSON.parse(text(js.body)), url);
      } catch {
        shopify = null;
      }
    }
  }
  const best = combine(
    [
      { step: "shopify", read: shopify },
      { step: "jsonld", read: fromJsonLd(html, url) },
      { step: "og", read: fromOg(html, url) },
    ],
    fromAvailabilityMap(html),
  );
  if (best && (best.read.title || best.read.price)) return { ...best.read, step: best.step, httpStatus: page.status };

  const fallback = await claudeRead(html, supabase, ownerId);
  if (fallback) return { ...fallback, step: "og", httpStatus: page.status, images: best?.read.images ?? [], note: "Read by Claude from the page's text." };
  return { ...(best?.read ?? EMPTY), step: best?.step ?? "og", httpStatus: page.status, note: "Little on this page could be read. Add a screenshot for more." };
}

const fallbackSchema = z.object({
  title: z.string().nullable(),
  brand: z.string().nullable(),
  price: z.number().nullable(),
  currency: z.string().nullable(),
  color: z.string().nullable(),
  sizes: z.array(z.object({ label: z.string(), available: z.boolean().nullable() })),
});

/** Haiku reads the page's visible text. Budgeted; null in mock mode, on refusal, or on any failure. */
async function claudeRead(html: string, supabase: SupabaseClient, ownerId: string): Promise<Omit<ProductRead, "step" | "httpStatus"> | null> {
  if (mockAllowed(process.env)) return null;
  const visible = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 12_000);
  if (visible.length < 40) return null;
  try {
    const budget = await checkBudget(supabase, ownerId, { model: FALLBACK_MODEL, critical: false });
    if (budget.kind === "refuse") return null;
    const model = await languageModel(budget.model);
    const result = await generateText({
      model: model.model,
      prompt:
        "This is the visible text of a shop's product page. Copy what it says about the one product for sale: " +
        "title, brand, price (a number), currency (ISO code), color, and the sizes listed (available only if the " +
        "page says so, else null). Use null for anything not on the page. Never guess.\n\n" + visible,
      output: Output.object({ schema: fallbackSchema, name: "product", description: "The product on this page." }),
      maxOutputTokens: 800,
      providerOptions: { anthropic: { thinking: { type: "disabled" as const } } },
    });
    try {
      await recordUsage(supabase, { purpose: "fitlab_link_read", model: budget.model, usage: usageOf(result.usage), critical: false });
    } catch (e) {
      console.error("fitlab link read usage:", e);
    }
    const o = result.output;
    return { ...EMPTY, title: o.title, brand: o.brand, price: o.price && o.price > 0 ? o.price : null, currency: o.currency?.toUpperCase() ?? null, color: o.color, sizes: o.sizes };
  } catch (e) {
    console.error("fitlab link read:", e instanceof Error ? e.message : e);
    return null;
  }
}

const EXT: Record<string, "jpg" | "png" | "webp"> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Download up to MAX_IMAGES product images: JPEG, PNG or WebP, at most 3 MB each. */
export async function downloadImages(urls: string[]): Promise<{ bytes: Uint8Array; ext: "jpg" | "png" | "webp"; type: string; source: string }[]> {
  const out = [];
  for (const source of urls.slice(0, MAX_IMAGES)) {
    const r = await get(source, "image/webp,image/png,image/jpeg");
    const type = (r?.type ?? "").split(";")[0].trim().toLowerCase();
    if (!r || r.status !== 200 || !EXT[type] || r.body.length === 0 || r.body.length > MAX_IMAGE_BYTES) continue;
    out.push({ bytes: r.body, ext: EXT[type], type, source });
  }
  return out;
}

/** A Pinterest pin's large image (the page's og:image, 736 px), as JPEG bytes, or null. */
export async function pinImage(url: string): Promise<Uint8Array | null> {
  const page = await get(url, "text/html");
  if (!page || page.status !== 200) return null;
  const img = ogImage(text(page.body), url);
  if (!img) return null;
  const r = await get(img, "image/jpeg");
  return r && r.status === 200 && r.type.startsWith("image/jpeg") && r.body.length <= MAX_IMAGE_BYTES ? r.body : null;
}
