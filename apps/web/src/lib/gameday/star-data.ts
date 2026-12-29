import "server-only";

import { unstable_cache } from "next/cache";

import { STAR_LEAGUES, parseStars, parseSummaryStars, type Star, type Stars } from "./stars";

// ESPN's public scoreboard, read server-side and kept only as the small map
// of stars (30 minutes). Football drops its leaders at kickoff, so a game in
// play or over is read once from its own summary (6 hours). Never stored.

const BASE = "https://site.api.espn.com/apis/site/v2/sports";
/** Summaries read for one league's day at most (~0.5 MB each). */
const SUMMARIES = 20;

async function read(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const gameStars = unstable_cache(
  async (path: string, id: string): Promise<[Star | null, Star | null]> => parseSummaryStars(await read(`${BASE}/${path}/summary?event=${id}`)),
  ["gameday-game-stars-v1"], { revalidate: 6 * 3600 },
);

const board = unstable_cache(
  async (path: string, query: string, day: string) => parseStars(await read(`${BASE}/${path}/scoreboard?dates=${day.replace(/-/g, "")}${query}`)),
  ["gameday-stars-v1"], { revalidate: 1800 },
);

/** The day's stars for these leagues. A league that won't read is left out and logged: its posters show logos. */
export async function loadStars(day: string, leagues: readonly string[]): Promise<Stars> {
  const out: Stars = {};
  await Promise.all(leagues.map(async (l) => {
    const lg = STAR_LEAGUES[l];
    if (!lg) return;
    try {
      const { stars, missing } = await board(lg.path, lg.query, day);
      Object.assign(out, stars);
      if (!lg.path.startsWith("football/")) return;
      await Promise.all(missing.slice(0, SUMMARIES).map(async (id) => {
        const [a, h] = await gameStars(lg.path, id);
        out[id] = [out[id]?.[0] ?? a, out[id]?.[1] ?? h];
      }));
    } catch (e) {
      console.error(`gameday: stars unread for ${l} ${day}: ${(e as Error).message}`);
    }
  }));
  return out;
}
