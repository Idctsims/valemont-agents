import { requireOwner } from "@/lib/auth";
import { FACE_GAMES_MAX, loadFaces } from "@/lib/betting/faces";
import { createClient } from "@/lib/supabase/server";

// GET /api/betting/faces?g=412,413: the players in those games. Asked for after
// the page is up, so ESPN never holds the prices back.

export const maxDuration = 30;

export async function GET(req: Request) {
  await requireOwner();
  const ids = [...new Set((new URL(req.url).searchParams.get("g") ?? "").split(",").map(Number))]
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  if (!ids.length || ids.length > FACE_GAMES_MAX) return new Response(null, { status: 404 });
  return Response.json(await loadFaces(await createClient(), ids), { headers: { "Cache-Control": "private, max-age=3600" } });
}
