import "server-only";

import { unstable_cache } from "next/cache";

import { workTitle } from "@/lib/arsenal/types";
import { searchTitles } from "@/lib/tmdb/client";

/** The poster of the film or series a card's source names, or null. Remembered for a week. */
const find = unstable_cache(
  async (sourceWork: string): Promise<string | null> => {
    const year = Number(/\b(19|20)\d{2}\b/.exec(sourceWork)?.[0] ?? 0);
    const hits = (await searchTitles(workTitle(sourceWork))).filter((h) => h.posterPath);
    const hit = hits.find((h) => h.year === year) ?? hits[0];
    return hit ? `https://image.tmdb.org/t/p/w780${hit.posterPath}` : null;
  },
  ["film-poster-1"],
  { revalidate: 7 * 86_400 },
);

export async function filmPoster(sourceWork: string): Promise<string | null> {
  try {
    return await find(sourceWork);
  } catch (e) {
    console.warn(`film poster: ${e instanceof Error ? e.message : "failed"}`);
    return null;
  }
}
