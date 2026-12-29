import { requireOwner } from "@/lib/auth";
import { briefFor } from "@/lib/brief/data";
import { loadSlate } from "@/lib/gameday/data";
import { gameDay } from "@/lib/gameday/slate";
import { weekGoals } from "@/lib/goals/data";
import { localToday } from "@/lib/goals/period";
import { skyGames } from "@/lib/home/day";
import { forYou } from "@/lib/screening/recs";
import { createClient } from "@/lib/supabase/server";
import { tmdbImage } from "@/lib/tmdb/services";
import { listVentures } from "@/lib/ventures/data";
import { EMPTY_OFFICE, edgesFrom, goalBars, type Office } from "@/lib/wags/office";

// GET /api/wags/office: the pictures for Wags's big screen and the three
// things he opens with. Reads only, no model. ?t=edges is asked for on its
// own, only when the question is about bets (it is the slow one). Each part
// stands alone: one that fails is left off the screen and logged.
export async function GET(req: Request) {
  await requireOwner();
  const supabase = await createClient();
  const part = <T,>(what: string, read: Promise<T>, none: T) =>
    read.catch((e: Error) => {
      console.error(`wags office ${what}: ${e.message}`);
      return none;
    });
  const send = (body: unknown) => Response.json(body, { headers: { "cache-control": "no-store" } });

  if (new URL(req.url).searchParams.get("t") === "edges") {
    const { data, error } = await supabase.rpc("ctx_consensus");
    if (error) console.error(`wags office edges: ${error.message}`);
    return send({ edges: edgesFrom(data) });
  }

  const today = localToday();
  const day = gameDay(new Date());
  const [brief, rows, recs, goals, ventures] = await Promise.all([
    part("brief", briefFor(supabase, today), null),
    part("games", loadSlate(supabase, { day, all: false, withTests: false }), []),
    part("films", forYou(supabase, { limit: 6 }), []),
    part("goals", weekGoals(supabase, today), []),
    part("ventures", listVentures(supabase), []),
  ]);
  const films = [...recs.filter((r) => r.tonight.length), ...recs.filter((r) => !r.tonight.length)]
    .flatMap((r) => {
      const poster = tmdbImage(r.posterPath, "w342");
      return poster ? [{ name: r.name, href: `/screening/title/${r.kind}/${r.tmdbId}`, poster, on: r.tonight[0] ?? null }] : [];
    })
    .slice(0, 3);
  const office: Office = {
    ...EMPTY_OFFICE,
    move: brief?.body.one_move ?? null,
    games: skyGames(rows, day).slice(0, 3),
    films,
    goals: goalBars(goals),
    ventures: ventures.filter((v) => !v.archived_at).map((v) => ({ name: v.name, slug: v.slug, moving: !!v.next_action })),
  };
  return send(office);
}
