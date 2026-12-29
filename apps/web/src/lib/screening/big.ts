import "server-only";

import { unstable_cache } from "next/cache";
import sharp from "sharp";

import { toneOf, type Tone } from "@/lib/pictures/tone";
import { discoverMood, titleDetails, titleProviders, type Kind } from "@/lib/tmdb/client";
import { splitProviders, tmdbImage } from "@/lib/tmdb/services";

import { MOODS, type MoodCard, type MoodKey } from "./moods";

// What the big screen needs beyond our own rows (owner, Dec 29): the wide
// picture, its colour, the seasons. TMDB's, remembered for a day. Anything
// missing leaves the poster and the room's own brown, never a broken page.

const DAY = 86_400;
const log = (what: string, e: unknown) => console.warn(`${what}: ${e instanceof Error ? e.message : "failed"}`);

const toneAt = unstable_cache(
  async (path: string): Promise<Tone | null> => {
    const src = tmdbImage(path, "w342")?.replace("/w342/", "/w300/");
    if (!src) return null;
    const res = await fetch(src, { signal: AbortSignal.timeout(6_000), cache: "no-store" });
    if (!res.ok) throw new Error(`picture answered ${res.status}`);
    const px = await sharp(Buffer.from(await res.arrayBuffer())).resize(24, 24, { fit: "fill" }).removeAlpha().raw().toBuffer();
    return toneOf(px);
  },
  ["title-tone-1"],
  { revalidate: 30 * DAY },
);

/** The page's colour from a picture on TMDB; null leaves the room's own. */
export async function titleTone(path: string | null): Promise<Tone | null> {
  if (!path) return null;
  try {
    return await toneAt(path);
  } catch (e) {
    log("title tone", e);
    return null;
  }
}

const wide = unstable_cache(
  async (kind: Kind, tmdbId: number) => {
    const t = await titleDetails(kind, tmdbId);
    return t && { backdropPath: t.backdropPath, seasons: t.seasons, rent: splitProviders(t.providers).rent[0]?.name ?? null };
  },
  ["title-wide-1"],
  { revalidate: DAY },
);

export type Wide = { backdropPath: string | null; seasons: number | null; rent: string | null; tone: Tone | null };

export async function wideTitle(kind: Kind, tmdbId: number, posterPath: string | null): Promise<Wide> {
  let w: Omit<Wide, "tone"> | null = null;
  try {
    w = await wide(kind, tmdbId);
  } catch (e) {
    log("title picture", e);
  }
  return { backdropPath: null, seasons: null, rent: null, ...w, tone: await titleTone(w?.backdropPath ?? posterPath) };
}

const moodRow = unstable_cache(
  async (key: MoodKey): Promise<MoodCard[]> => {
    const hits = await discoverMood(MOODS.find((m) => m.key === key)!);
    return Promise.all(hits.map(async (h) => {
      const p = await titleProviders(h.kind, h.tmdbId).catch(() => null);
      return { tmdbId: h.tmdbId, kind: h.kind, name: h.name, posterPath: h.posterPath, service: splitProviders(p).tonight[0]?.service ?? null };
    }));
  },
  ["screening-mood-1"],
  { revalidate: DAY },
);
export const moodTitles = (key: MoodKey) => moodRow(key);
