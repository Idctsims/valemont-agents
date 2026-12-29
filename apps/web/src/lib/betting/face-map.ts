// A game's players for the player cards. Pure: no I/O (faces.ts reads ESPN).

import { faceUrl } from "@/lib/gameday/stars";
import { posterColors, shortTeam, slateTeam, type SlateSide } from "@/lib/gameday/teams";

import { normName } from "./parlays";

/** p: a player by plain name → [ESPN's headshot key, 0 away or 1 home]; t: the two teams, away first. */
export type GameFaces = { lg: string; t?: [SlateSide, SlateSide]; p: Record<string, [string, 0 | 1]> };

/** "Rockets at Lakers" */
export function gameName(f: GameFaces | undefined): string | undefined {
  if (!f?.t) return undefined;
  const [a, h] = f.t.map((s, i) => shortTeam(f.lg, slateTeam(s, [s.loc, s.nick].filter(Boolean).join(" "), !!i)));
  return a && h ? `${a} at ${h}` : undefined;
}

/** A player's photo, and their team's colour for the band behind it. */
export function playerFace(f: GameFaces | undefined, name: string): { img?: string; color?: string } {
  const hit = f?.p[normName(name)];
  if (!f || !hit) return {};
  const c = f.t && (posterColors(f.t[hit[1]], undefined) as Record<string, string>)["--a"];
  return { img: faceUrl(hit[0]), ...(c ? { color: c } : {}) };
}
