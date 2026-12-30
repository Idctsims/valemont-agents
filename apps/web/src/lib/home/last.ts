import "server-only";

import { unstable_cache } from "next/cache";

import { HELD_FOR_MS, type Last, fresh } from "./last-rule";

/** What a card showed last time, at once; null the first time, or when it is
 * too old to show. The entry is always stale, so Next hands it back and saves
 * the new one behind it: `live` is the read the card is making anyway, so this
 * asks the database for nothing. A failed read (null) never replaces it. */
export async function lastSeen<T>(card: string, live: Promise<T | null>): Promise<T | null> {
  try {
    const last = await unstable_cache(
      async (): Promise<Last<T>> => {
        const v = await live;
        if (v === null) throw new Error("nothing read"); // keep the one before
        return { v, at: Date.now() };
      },
      ["home-last", card],
      { revalidate: 1 },
    )();
    return fresh(last, Date.now(), HELD_FOR_MS);
  } catch {
    return null; // the first visit, and the read failed: held() has logged why
  }
}
