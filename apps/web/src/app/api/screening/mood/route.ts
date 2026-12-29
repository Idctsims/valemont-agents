import { requireOwner } from "@/lib/auth";
import { moodTitles } from "@/lib/screening/big";
import { titleStates } from "@/lib/screening/data";
import { MOODS } from "@/lib/screening/moods";
import { createClient } from "@/lib/supabase/server";

// GET /api/screening/mood?m=romcom: what's on the owner's services in that
// mood, without what they've already seen or turned down. Owner only.

export const maxDuration = 30;

export async function GET(req: Request) {
  await requireOwner();
  const mood = MOODS.find((m) => m.key === new URL(req.url).searchParams.get("m"));
  if (!mood) return Response.json({ error: "Unknown mood." }, { status: 400 });
  try {
    const all = await moodTitles(mood.key);
    const states = await titleStates(await createClient(), all);
    const results = all.filter((t) => {
      const s = states.get(`${t.kind}:${t.tmdbId}`);
      return !s || !(s.seen || s.shelf === "finished" || s.reaction === "not_interested");
    });
    return Response.json({ results }, { headers: { "cache-control": "private, max-age=600" } });
  } catch (e) {
    console.error(`screening mood: ${e instanceof Error ? e.message : String(e)}`);
    return Response.json({ error: "Couldn't load these. Try again." }, { status: 502 });
  }
}
