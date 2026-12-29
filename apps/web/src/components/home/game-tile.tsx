"use client";

import Link from "next/link";

import { isLive, statusLabel } from "@/lib/gameday/slate";
import { gameLine, gameTitle, skyGames } from "@/lib/home/day";

import { useLiveSlate } from "./live-slate";
import { TeamLogo, splitVars } from "./team-logo";

/** The nth game of the day as a tile: its score while it plays, its time before. */
export function GameTile({ day, nth }: { day: string; nth: number }) {
  const { rows } = useLiveSlate();
  const r = skyGames(rows, day)[nth];
  if (!r?.tm) return null;
  const [a, h] = r.tm;
  const scored = r.status !== "scheduled" && r.score?.away != null;
  return (
    <Link href={`/gameday/${r.id}`} data-testid="tile-game" className="tile tile-wide split tile-game" style={splitVars(a.color, h.color)}>
      <span className={`text-sm ${isLive(r) ? "is-live" : ""}`}>{statusLabel(r) ?? gameLine(r)}</span>
      <span className="tile-score font-display">
        <TeamLogo logo={a.logo} name={a.nick ?? ""} className="tile-logo" />
        <span>{scored ? r.score!.away : ""}</span>
        <span>{scored ? r.score!.home : ""}</span>
        <TeamLogo logo={h.logo} name={h.nick ?? ""} className="tile-logo" />
      </span>
      <span className="truncate text-sm">{gameTitle(r)}</span>
    </Link>
  );
}
