"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { pollLive } from "@/app/(app)/gameday/actions";
import {
  POLL_SECONDS, applyPatches, followedLine, isLive, kindOf, leaderLine, pollIds, startLabel, statusLabel,
  type SlateRow,
} from "@/lib/gameday/slate";

// The detail page's score and clock header, polled like the slate: every
// POLL_SECONDS while the tab is visible and this game is in play or due.

export function EventScore({ initial, when, league }: { initial: SlateRow; when: string; league: string }) {
  const [row, setRow] = useState(initial);
  const [polls, setPolls] = useState(0);
  const rowRef = useRef(row);
  useEffect(() => {
    rowRef.current = row;
  }, [row]);
  // eslint-disable-next-line react-hooks/purity
  const hot = useMemo(() => pollIds([row], Date.now()).length > 0, [row]);

  const poll = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const ids = pollIds([rowRef.current], Date.now());
    if (ids.length === 0) return;
    const res = await pollLive(ids);
    if (res.ok) setRow((cur) => applyPatches([cur], res.rows)[0]);
    setPolls((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!hot) return;
    const id = window.setInterval(poll, POLL_SECONDS * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [hot, poll]);

  const live = isLive(row);
  const status = statusLabel(row);
  const kind = kindOf(row.league);
  const scored = !!row.score && (live || row.status === "final" || row.status === "suspended");

  return (
    <div data-testid="event-score" data-status={row.status} data-polling={hot ? "true" : "false"} data-polls={polls} className="gm-foot">
      <span className="gm-when">
        <span>{league}</span>
        <span data-testid="event-when">
          {live && <i aria-hidden className="gm-dot" />}
          {status ?? `${when}, ${startLabel(row)}`}
          {live && row.clock ? `, ${row.clock}` : ""}
        </span>
      </span>
      <span className="gm-name">{row.title ?? (row.away && row.home ? `${row.away} at ${row.home}` : "")}</span>
      {row.session && <span className="gm-line">{row.session}</span>}
      {scored && kind === "game" && <span className="gm-line">{row.score?.away} to {row.score?.home}</span>}
      {scored && row.score?.leader?.name && (
        <span data-testid="event-leader" className="gm-line">
          Leader: {kind === "golf_round" ? leaderLine(row.score.leader) : row.score.leader.name}
        </span>
      )}
      {scored && kind === "golf_round" && (row.score?.followed ?? []).map((g) => (
        <span key={g.name} data-testid="event-followed" className="gm-line">{followedLine(g)}</span>
      ))}
      {scored && row.score?.sets && <span className="gm-line">{row.score.sets.map((s) => s.join("–")).join("  ")}</span>}
    </div>
  );
}
