import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { faceKey } from "@/lib/gameday/stars";
import { slateSides, type TeamRow } from "@/lib/gameday/teams";

import type { GameFaces } from "./face-map";
import { roster } from "./parlay-live";
import { normName } from "./parlays";

// Who plays in these games, for the player cards (the approved mock, owner,
// Dec 29): ESPN's rosters (cached a day), each player's photo and side, and
// both teams' names and colours from the row the worker already keeps.

export const FACE_GAMES_MAX = 24;

type Row = { id: number; espn_id: string; league: string; home: string | null; away: string | null;
             participants: Record<string, Record<string, unknown>> | null };

export async function loadFaces(supabase: SupabaseClient, ids: number[]): Promise<Record<string, GameFaces>> {
  const { data, error } = await supabase.from("sports_events").select("id, espn_id, league, home, away, participants")
    .in("id", ids.slice(0, FACE_GAMES_MAX)).eq("kind", "game");
  if (error) throw new Error(`couldn't read the games: ${error.message}`);
  const rows = (data ?? []) as unknown as Row[];
  const { data: lg } = await supabase.from("sports_leagues").select("code, espn_path").in("code", [...new Set(rows.map((r) => r.league))]);
  const paths = new Map(((lg ?? []) as { code: string; espn_path: string | null }[]).map((x) => [x.code, x.espn_path]));
  const out: Record<string, GameFaces> = {};
  await Promise.all(rows.map(async (r) => {
    const str = (s: "away" | "home", k: string) => { const v = r.participants?.[s]?.[k]; return typeof v === "string" ? v : null; };
    const t: TeamRow = { id: r.id, aloc: str("away", "loc"), an: str("away", "nick"), al: str("away", "logo"), ac: str("away", "color"),
                         hloc: str("home", "loc"), hn: str("home", "nick"), hl: str("home", "logo"), hc: str("home", "color"),
                         aa: str("away", "alt"), ha: str("home", "alt") };
    const sides = slateSides(t);
    const path = paths.get(r.league);
    const f: GameFaces = { lg: r.league, ...(sides ? { t: sides } : {}), p: {} };
    if (path && /^[a-z]+\/[a-z0-9.-]+$/.test(path) && !r.espn_id.startsWith("e2e-")) {
      await Promise.all((["away", "home"] as const).map(async (s, i) => {
        const id = str(s, "id");
        if (!id || !/^\d+$/.test(id)) return;
        for (const [name, img] of await roster(path, id)) {
          const k = faceKey(img);
          if (k) f.p[normName(name)] = [k, i as 0 | 1];
        }
      }));
    }
    out[r.id] = f;
  }));
  return out;
}
