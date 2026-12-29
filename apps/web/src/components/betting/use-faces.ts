"use client";

import { useEffect, useRef, useState } from "react";

import type { GameFaces } from "@/lib/betting/face-map";

const AT_ONCE = 24;

/** The players of the games shown. A failed read leaves initials up. */
export function useFaces(games: readonly (number | undefined)[]): Record<string, GameFaces> {
  const [faces, setFaces] = useState<Record<string, GameFaces>>({});
  const asked = useRef(new Set<number>());
  const key = [...new Set(games.filter((g): g is number => !!g))].sort((a, b) => a - b).join(",");
  useEffect(() => {
    const want = (key ? key.split(",").map(Number) : []).filter((g) => !asked.current.has(g));
    for (let i = 0; i < want.length; i += AT_ONCE) {
      const some = want.slice(i, i + AT_ONCE);
      some.forEach((g) => asked.current.add(g));
      fetch(`/api/betting/faces?g=${some.join(",")}`)
        .then((r) => (r.ok ? (r.json() as Promise<Record<string, GameFaces>>) : Promise.reject(new Error(String(r.status)))))
        .then((f) => setFaces((cur) => ({ ...cur, ...f })))
        .catch(() => some.forEach((g) => asked.current.delete(g)));
    }
  }, [key]);
  return faces;
}
