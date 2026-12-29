import type { Anchor } from "./vibe";

/** A title page's "more like this", as an address: ?like=movie:98&label=Gladiator&year=2000. */
export function likeHref(kind: "movie" | "tv", tmdbId: number, name: string, year: string | null): string {
  return `/screening/find?like=${kind}:${tmdbId}&label=${encodeURIComponent(name)}${year ? `&year=${year}` : ""}`;
}

/** That address back as an anchor (anything else: none). */
export function parseLike(like: string | undefined, label: string | undefined, year: string | undefined): Anchor | null {
  const m = /^(movie|tv):(\d{1,10})$/.exec(like ?? "");
  const name = (label ?? "").trim().slice(0, 180);
  if (!m || name.length < 1) return null;
  const y = Number(year);
  return { kind: m[1] as "movie" | "tv", id: Number(m[2]), label: name, year: Number.isInteger(y) && y > 1800 ? y : null };
}
