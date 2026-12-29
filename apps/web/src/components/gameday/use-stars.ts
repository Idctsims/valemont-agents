"use client";

import { useEffect, useRef, useState } from "react";

import type { SlateRow } from "@/lib/gameday/slate";
import { STAR_LEAGUES, type Stars } from "@/lib/gameday/stars";

/** The stars of the games shown, one request a day of games. A failed read leaves the logos up. */
export function useStars(rows: readonly Pick<SlateRow, "eid" | "league" | "day">[]): Stars {
  const [stars, setStars] = useState<Stars>({});
  const asked = useRef(new Set<string>());
  const keys = [...new Set(rows.filter((r) => r.eid && Object.hasOwn(STAR_LEAGUES, r.league)).map((r) => `${r.day}|${r.league}`))].sort().join(",");
  useEffect(() => {
    const days = new Map<string, string[]>();
    for (const k of keys ? keys.split(",") : []) {
      if (asked.current.has(k)) continue;
      asked.current.add(k);
      const [day, league] = k.split("|");
      days.set(day, [...(days.get(day) ?? []), league]);
    }
    for (const [day, leagues] of days) {
      fetch(`/api/gameday/stars?day=${day}&l=${leagues.join(",")}`)
        .then((r) => (r.ok ? (r.json() as Promise<Stars>) : Promise.reject(new Error(String(r.status)))))
        .then((s) => setStars((cur) => ({ ...cur, ...s })))
        .catch(() => leagues.forEach((l) => asked.current.delete(`${day}|${l}`)));
    }
  }, [keys]);
  return stars;
}
