import "server-only";

import { normalizeLens, normalizeShopping, readAccount, type Hit, type Lane } from "./finder";

// SerpApi (Fit Lab 6.4): the only reader of SERPAPI_KEY, server-side only.
// The account check is free (it does not count as a search). The key never
// appears in an error: any message is scrubbed of it before it leaves here.

const BASE = "https://serpapi.com";
const TIMEOUT_MS = 25_000;

export function serpKey(): string | null {
  const k = process.env.SERPAPI_KEY?.trim();
  return k ? k : null;
}

function scrub(message: string, key: string): string {
  return message.split(key).join("[key]").slice(0, 300);
}

async function getJson(url: URL, key: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new Error(scrub(`SerpApi unreachable: ${(e as Error).message}`, key));
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (!res.ok || (body && typeof body.error === "string")) {
    const why = body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
    throw new Error(scrub(`SerpApi: ${why}`, key));
  }
  return body;
}

export async function serpAccount(key: string): Promise<{ left: number | null; used: number | null }> {
  const url = new URL("/account.json", BASE);
  url.searchParams.set("api_key", key);
  return readAccount(await getJson(url, key));
}

/** One search. `exact`: Google Lens on an image URL; `similar`: Google Shopping on a query. */
export async function serpSearch(lane: Lane, arg: string, key: string): Promise<Hit[]> {
  const url = new URL("/search.json", BASE);
  if (lane === "exact") {
    url.searchParams.set("engine", "google_lens");
    url.searchParams.set("url", arg);
  } else {
    url.searchParams.set("engine", "google_shopping");
    url.searchParams.set("q", arg);
  }
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "us");
  url.searchParams.set("api_key", key);
  const json = await getJson(url, key);
  return lane === "exact" ? normalizeLens(json) : normalizeShopping(json);
}
