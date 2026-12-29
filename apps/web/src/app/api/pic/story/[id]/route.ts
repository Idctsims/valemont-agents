import { requireOwner } from "@/lib/auth";
import { picWidth } from "@/lib/pictures/find";
import { servePicture } from "@/lib/pictures/serve";
import { createClient } from "@/lib/supabase/server";

// GET /api/pic/story/123?w=480: the picture its publisher names for a story.
// Owner only, and only for a story in the feed: never an address from the
// request, so this cannot be used to fetch anything else.

export const maxDuration = 30;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return new Response(null, { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase.from("v_feed_stories").select("lead_url").eq("id", id).maybeSingle();
  const url = (data as { lead_url: string | null } | null)?.lead_url;
  if (!url) return new Response(null, { status: 404 });
  return servePicture(url, picWidth(new URL(req.url).searchParams.get("w")));
}
