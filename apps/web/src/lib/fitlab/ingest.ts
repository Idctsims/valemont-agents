// Reading a product page (Fit Lab 6.2, db/098; docs/fitlab_phase62.md §4).
// Pure: HTML and JSON in, what the page says out. The fetching is in
// link.ts (server only). The ladder, cheapest and most exact first:
//   shopify           /products/<handle>.js: every variant with `available`
//   jsonld            schema.org Product / ProductGroup (SKIMS, DXL)
//   availability_map  Ralph Lauren's per-size `orderable`
//   og                Open Graph title, image, price
// A page that refuses a server (Cloudflare, Akamai) is `blocked`: nothing on
// it is guessed.

export type Step = "shopify" | "jsonld" | "availability_map" | "og" | "blocked" | "manual";
export type SizeRow = { label: string; available: boolean | null };

export type ProductRead = {
  step: Step;
  httpStatus: number | null;
  title: string | null;
  brand: string | null;
  color: string | null;
  price: number | null;
  currency: string | null;
  images: string[];
  sizes: SizeRow[];
  note: string | null;
};

export const EMPTY: Omit<ProductRead, "step" | "httpStatus"> = {
  title: null, brand: null, color: null, price: null, currency: null, images: [], sizes: [], note: null,
};

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t && t.length <= max ? t : t ? t.slice(0, max) : null;
};

const decode = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

function absolute(u: unknown, base: string): string | null {
  if (typeof u !== "string" || !u) return null;
  try {
    const url = new URL(u.startsWith("//") ? `https:${u}` : u, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function priceOf(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^0-9.]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 && n < 1_000_000 ? Math.round(n * 100) / 100 : null;
}

const currencyOf = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : null);

/** A server-refusing answer: a block status or a bot-challenge page. */
export function looksBlocked(status: number, html: string): boolean {
  if ([401, 403, 429, 503].includes(status)) return true;
  return /cf-chl|challenge-platform|<title>\s*Just a moment|Access Denied|px-captcha|captcha-delivery/i.test(html.slice(0, 20000));
}

// ------------------------------------------------------------ JSON-LD

function ldBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      out.push(JSON.parse(m[1].trim()));
    } catch {
      // a broken block is skipped
    }
  }
  return out;
}

function flatten(node: unknown): Record<string, unknown>[] {
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    return [o, ...(o["@graph"] ? flatten(o["@graph"]) : [])];
  }
  return [];
}

const typeIs = (o: Record<string, unknown>, t: string) =>
  o["@type"] === t || (Array.isArray(o["@type"]) && (o["@type"] as unknown[]).includes(t));

function offerOf(o: Record<string, unknown>): Record<string, unknown> | null {
  const off = o.offers;
  const first = Array.isArray(off) ? off[0] : off;
  return first && typeof first === "object" ? (first as Record<string, unknown>) : null;
}

const availability = (v: unknown): boolean | null =>
  typeof v === "string" ? (/InStock|LimitedAvailability|PreOrder/i.test(v) ? true : /OutOfStock|SoldOut|Discontinued/i.test(v) ? false : null) : null;

function sizeLabel(v: unknown): string | null {
  if (typeof v === "string") return clean(v, 30);
  if (v && typeof v === "object") return clean((v as Record<string, unknown>).name, 30);
  return null;
}

function images(v: unknown, base: string): string[] {
  const list = Array.isArray(v) ? v : v ? [v] : [];
  return list
    .map((x) => absolute(typeof x === "object" && x ? (x as Record<string, unknown>).url ?? (x as Record<string, unknown>).contentUrl : x, base))
    .filter((x): x is string => !!x);
}

export function fromJsonLd(html: string, base: string): Omit<ProductRead, "step" | "httpStatus"> | null {
  const nodes = ldBlocks(html).flatMap(flatten);
  const group = nodes.find((o) => typeIs(o, "ProductGroup"));
  const product = group ?? nodes.find((o) => typeIs(o, "Product"));
  if (!product) return null;
  const variants = (Array.isArray(group?.hasVariant) ? (group!.hasVariant as Record<string, unknown>[]) : []).filter((v) => v && typeof v === "object");
  const firstOffer = offerOf(product) ?? (variants[0] ? offerOf(variants[0]) : null);
  const brand = product.brand && typeof product.brand === "object" ? (product.brand as Record<string, unknown>).name : product.brand;
  const sizes: SizeRow[] = [];
  for (const v of variants) {
    const label = sizeLabel(v.size);
    if (label && !sizes.some((s) => s.label === label)) sizes.push({ label, available: availability(offerOf(v)?.availability) });
  }
  return {
    title: clean(product.name, 200),
    brand: clean(brand, 120),
    color: clean(product.color, 60),
    price: priceOf(firstOffer?.price ?? firstOffer?.lowPrice),
    currency: currencyOf(firstOffer?.priceCurrency),
    images: [...new Set([...images(product.image, base), ...variants.flatMap((v) => images(v.image, base))])].slice(0, 8),
    sizes,
    note: null,
  };
}

// ---------------------------------------------------- availability map

export function fromAvailabilityMap(html: string): SizeRow[] {
  const m = /class="[^"]*availability-map[^"]*"[^>]*>(\{[\s\S]*?\})<\//i.exec(html);
  if (!m) return [];
  try {
    const d = JSON.parse(decode(m[1])) as { attributes?: Record<string, { value?: string; orderable?: boolean }[]> };
    const sizes = d.attributes?.primarysize ?? d.attributes?.size ?? [];
    return sizes
      .map((s) => ({ label: clean(s.value, 30) ?? "", available: typeof s.orderable === "boolean" ? s.orderable : null }))
      .filter((s) => s.label);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------- Open Graph

function meta(html: string, prop: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop.replace(/[.:]/g, "\\$&")}["'][^>]*>`, "i");
  const tag = re.exec(html)?.[0];
  if (!tag) return null;
  return clean(decode(/content=["']([^"']*)["']/i.exec(tag)?.[1] ?? ""), 2048);
}

export function fromOg(html: string, base: string): Omit<ProductRead, "step" | "httpStatus"> | null {
  const title = meta(html, "og:title");
  const image = absolute(meta(html, "og:image"), base);
  if (!title && !image) return null;
  return {
    ...EMPTY,
    title: title ? clean(title, 200) : null,
    brand: meta(html, "product:brand") ?? meta(html, "og:site_name"),
    price: priceOf(meta(html, "product:price:amount") ?? meta(html, "og:price:amount")),
    currency: currencyOf(meta(html, "product:price:currency") ?? meta(html, "og:price:currency")),
    images: image ? [image] : [],
  };
}

export const ogImage = (html: string, base: string) => absolute(meta(html, "og:image"), base);

// ------------------------------------------------------------- Shopify

/** The handle when this looks like a Shopify product page, else null. */
export function shopifyHandle(url: string, html: string): string | null {
  const m = /\/products\/([^/?#]+)/.exec(new URL(url).pathname);
  return m && /cdn\.shopify\.com|Shopify\.theme|shopify-section/i.test(html) ? m[1] : null;
}

type ShopifyJs = {
  title?: string; vendor?: string; price?: number; images?: string[]; options?: (string | { name?: string })[];
  variants?: { title?: string; option1?: string; option2?: string; option3?: string; available?: boolean }[];
};

export function fromShopifyJs(js: ShopifyJs, base: string): Omit<ProductRead, "step" | "httpStatus"> | null {
  if (!js || !Array.isArray(js.variants)) return null;
  const names = (js.options ?? []).map((o) => (typeof o === "string" ? o : o?.name ?? "").toLowerCase());
  const at = names.findIndex((n) => /size/.test(n));
  const pick = (v: NonNullable<ShopifyJs["variants"]>[number]) =>
    at === 0 ? v.option1 : at === 1 ? v.option2 : at === 2 ? v.option3 : v.title;
  const sizes: SizeRow[] = [];
  for (const v of js.variants) {
    const label = clean(pick(v), 30);
    if (!label) continue;
    const prev = sizes.find((s) => s.label === label);
    // A size is available if ANY of its colourways is.
    if (prev) prev.available = prev.available || !!v.available;
    else sizes.push({ label, available: typeof v.available === "boolean" ? v.available : null });
  }
  return {
    ...EMPTY,
    title: clean(js.title, 200),
    brand: clean(js.vendor, 120),
    price: typeof js.price === "number" ? priceOf(js.price / 100) : null,
    images: (js.images ?? []).map((i) => absolute(i, base)).filter((x): x is string => !!x).slice(0, 8),
    sizes,
  };
}

// -------------------------------------------------------------- robots

/** Does robots.txt let a generic agent fetch this path? Longest match wins; Allow wins a tie. */
export function robotsAllows(robots: string, path: string): boolean {
  let inStar = false;
  let best = { len: -1, allow: true };
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "user-agent") {
      inStar = val === "*";
      continue;
    }
    if (!inStar || (key !== "disallow" && key !== "allow") || !val) continue;
    const pattern = new RegExp("^" + val.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
    if (pattern.test(path) && (val.length > best.len || (val.length === best.len && key === "allow"))) {
      best = { len: val.length, allow: key === "allow" };
    }
  }
  return best.allow;
}

// ---------------------------------------------------------- Pinterest

export function isPinterest(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === "pin.it" || /(^|\.)pinterest\.[a-z.]+$/.test(h);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------- the ladder

/** The best read from what was fetched: the first rung with a product, sizes filled from the next rungs. */
export function combine(
  parts: { step: Exclude<Step, "blocked" | "manual">; read: Omit<ProductRead, "step" | "httpStatus"> | null }[],
  extraSizes: SizeRow[],
): { step: Step; read: Omit<ProductRead, "step" | "httpStatus"> } | null {
  const found = parts.filter((p) => p.read) as { step: Exclude<Step, "blocked" | "manual">; read: Omit<ProductRead, "step" | "httpStatus"> }[];
  if (found.length === 0) return null;
  const head = found[0];
  const merged = { ...head.read };
  for (const p of found.slice(1)) {
    merged.title ??= p.read.title;
    merged.brand ??= p.read.brand;
    merged.color ??= p.read.color;
    merged.price ??= p.read.price;
    merged.currency ??= p.read.currency;
    if (merged.images.length === 0) merged.images = p.read.images;
    if (merged.sizes.length === 0) merged.sizes = p.read.sizes;
  }
  if (merged.sizes.length === 0 && extraSizes.length) {
    merged.sizes = extraSizes;
    return { step: "availability_map", read: merged };
  }
  return { step: head.step, read: merged };
}
