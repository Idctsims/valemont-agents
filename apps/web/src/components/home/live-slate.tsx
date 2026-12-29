"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { pollLive } from "@/app/(app)/gameday/actions";
import type { LivePatch, SlateRow } from "@/lib/gameday/slate";

// One minute's poll for every game Home shows (the sky and its tiles), only
// while one could be playing and only while the page is in front.

const POLL_MS = 60_000;
const Slate = createContext<{ rows: SlateRow[]; now: number }>({ rows: [], now: 0 });

export const useLiveSlate = () => useContext(Slate);

export function LiveSlate({ rows, now: first, children }: { rows: SlateRow[]; now: number; children: React.ReactNode }) {
  const [patches, setPatches] = useState<Record<number, LivePatch>>({});
  const [now, setNow] = useState(first);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      const at = Date.now();
      setNow(at);
      const ids = rows.filter((r) => r.status !== "final" && Date.parse(r.at) < at + 5 * 60_000).map((r) => r.id);
      if (!ids.length) return;
      // The last score stays up when one read fails; the next is a minute away.
      const r = await pollLive(ids).catch(() => null);
      if (live && r?.ok) setPatches((p) => ({ ...p, ...Object.fromEntries(r.rows.map((x) => [x.id, x])) }));
    };
    const id = setInterval(tick, POLL_MS);
    const back = () => void tick();
    document.addEventListener("visibilitychange", back);
    return () => {
      live = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", back);
    };
  }, [rows]);

  const value = useMemo(
    () => ({ rows: rows.map((r) => (patches[r.id] ? { ...r, ...patches[r.id] } : r)), now }),
    [rows, patches, now],
  );
  return <Slate.Provider value={value}>{children}</Slate.Provider>;
}
