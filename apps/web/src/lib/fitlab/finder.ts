// The finder (Fit Lab 6.4; docs/fitlab_phase63_64.md). Pure helpers shared by
// the server action and the unit tests: SerpApi's two answers normalized to one
// shape, the Shopping query from an item, the cache key's input, and the quota
// rule ($0: SerpApi's free plan, 250 searches a month, refused at the floor).

import type { SizeProfile } from "./profile";

/** The finder refuses when SerpApi reports this many searches left or fewer. */
export const FLOOR = 25;
/** One push a month once this many searches are used. */
export const WARN_USED = 200;
/** A search is reused for this long (a repeat tap costs nothing). */
export const CACHE_DAYS = 30;
export const MAX_RESULTS = 20;

export type Lane = "exact" | "similar";

export type Hit = {
  title: string;
  link: string;
  source: string | null;
  thumbnail: string | null;
  price: number | null;
  currency: string | null;
  priceText: string | null;
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

const CURRENCY: Record<string, string> = { "$": "USD", "£": "GBP", "€": "EUR", "¥": "JPY", "C$": "CAD", "A$": "AUD" };

function httpsLink(v: unknown): string | null {
  const s = str(v, 2048);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function hit(title: unknown, link: unknown, source: unknown, thumb: unknown, price: number | null, currency: string | null, priceText: string | null): Hit | null {
  const t = str(title, 200);
  const l = httpsLink(link);
  if (!t || !l) return null;
  return { title: t, link: l, source: str(source, 80), thumbnail: httpsLink(thumb), price, currency, priceText };
}

/** Google Lens (exact lane): `visual_matches`, each `price: {value, extracted_value, currency}`. */
export function normalizeLens(json: unknown): Hit[] {
  const rows = obj(json)?.visual_matches;
  if (!Array.isArray(rows)) return [];
  const out: Hit[] = [];
  for (const r of rows) {
    const o = obj(r);
    if (!o) continue;
    const p = obj(o.price);
    const cur = str(p?.currency, 4);
    const h = hit(o.title, o.link, o.source, o.thumbnail, num(p?.extracted_value),
                  cur ? (CURRENCY[cur] ?? (/^[A-Z]{3}$/.test(cur) ? cur : null)) : null, str(p?.value, 30));
    if (h) out.push(h);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

/** Google Shopping (similar lane): `shopping_results`, `extracted_price`, `price` text. */
export function normalizeShopping(json: unknown): Hit[] {
  const rows = obj(json)?.shopping_results;
  if (!Array.isArray(rows)) return [];
  const out: Hit[] = [];
  for (const r of rows) {
    const o = obj(r);
    if (!o) continue;
    const text = str(o.price, 30);
    const sym = text?.match(/^[^\d\s]+/)?.[0] ?? null;
    const h = hit(o.title, o.link ?? o.product_link, o.source, o.thumbnail, num(o.extracted_price),
                  sym ? (CURRENCY[sym] ?? null) : null, text);
    if (h) out.push(h);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

const TOP_BIG = new Set(["3XL", "4XL", "5XL", "6XL", "7XL", "8XL"]);

/** Does the profile call for big-and-tall sizing (a tall top, or 3XL and up)? */
export function bigAndTall(profile: SizeProfile | null): boolean {
  return !!profile && (profile.tops.tall || TOP_BIG.has(profile.tops.letter));
}

/** The Shopping query: the item's colour, brand guess and category, plus "big and tall" when the profile says so. */
export function shoppingQuery(item: { category: string; brand_guess: string | null; attributes: Record<string, string> },
                              profile: SizeProfile | null): string {
  const a = item.attributes;
  const colour = a.color ?? a.colour ?? a.colorway ?? null;
  const words = [item.brand_guess, colour, a.material ?? null, item.category, bigAndTall(profile) ? "big and tall" : null];
  return words.filter((w): w is string => !!w && !!w.trim()).map((w) => w.trim()).join(" ").replace(/\s+/g, " ").slice(0, 200);
}

/** What the cache is keyed on (hashed server-side): the exact lane on the item and its box, the similar lane on the query. */
export function cacheInput(lane: Lane, itemId: number, box: number[] | null, query: string | null): string {
  return lane === "exact" ? `v1|exact|${itemId}|${(box ?? []).join(",")}` : `v1|similar|${(query ?? "").toLowerCase()}`;
}

/** SerpApi's account answer: searches left and used this month. */
export function readAccount(json: unknown): { left: number | null; used: number | null } {
  const o = obj(json);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { left: n(o?.total_searches_left) ?? n(o?.plan_searches_left), used: n(o?.this_month_usage) };
}

/** Refuse at the floor; unknown counts as refused (the $0 rule fails closed). */
export function quotaRefusal(left: number | null): string | null {
  if (left === null) return "Couldn't read the search allowance from SerpApi, so the finder won't search. Try again later.";
  if (left <= FLOOR) return `Only ${left} searches are left this month. The finder stops at ${FLOOR} so it never needs a paid plan; it resets next month.`;
  return null;
}
