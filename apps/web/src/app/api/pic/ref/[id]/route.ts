import { requireOwner } from "@/lib/auth";
import type { Category } from "@/lib/arsenal/types";
import { filmPoster } from "@/lib/pictures/film";
import { picWidth } from "@/lib/pictures/find";
import { serveImage, servePicture } from "@/lib/pictures/serve";
import { createClient } from "@/lib/supabase/server";

// GET /api/pic/ref/123?w=480: an Arsenal card's picture. A film or series
// shows its poster; everything else shows the picture its source page names.
// Owner only, and only for a card that exists: never an address from the
// request.

export const maxDuration = 30;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return new Response(null, { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("arsenal_refs").select("category, source_work, source_url").eq("id", id).maybeSingle();
  const r = data as { category: Category; source_work: string; source_url: string | null } | null;
  if (!r) return new Response(null, { status: 404 });
  const width = picWidth(new URL(req.url).searchParams.get("w"));
  if (r.category === "film_tv") {
    const poster = await filmPoster(r.source_work);
    if (poster) return serveImage(poster, width);
  }
  if (!r.source_url) return new Response(null, { status: 404 });
  return servePicture(r.source_url.replace("://en.wikiquote.org/", "://en.wikipedia.org/"), width);
}
