/** Longer ago than this, a card waits for the new one instead. */
export const HELD_FOR_MS = 18 * 3600_000;

export type Last<T> = { v: T; at: number };

export function fresh<T>(last: Last<T>, now: number, forMs: number): T | null {
  return now - last.at <= forMs ? last.v : null;
}
