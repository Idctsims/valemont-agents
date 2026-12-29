import { requireOwner } from "@/lib/auth";
import { STAR_LEAGUES } from "@/lib/gameday/stars";
import { loadStars } from "@/lib/gameday/star-data";

// GET /api/gameday/stars?day=2026-12-30&l=nba,nfl: the players on that day's
// posters. Asked for after the page is up, so ESPN never holds it back.

export const maxDuration = 30;

export async function GET(req: Request) {
  await requireOwner();
  const q = new URL(req.url).searchParams;
  const day = q.get("day") ?? "";
  const leagues = [...new Set((q.get("l") ?? "").split(","))].filter((l) => Object.hasOwn(STAR_LEAGUES, l));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !leagues.length) return new Response(null, { status: 404 });
  return Response.json(await loadStars(day, leagues), { headers: { "Cache-Control": "private, max-age=900" } });
}
