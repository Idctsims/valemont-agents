import { requireOwner } from "@/lib/auth";
import { isOwnerName } from "@/lib/feed/apps";
import { serveImage } from "@/lib/pictures/serve";

// GET /api/pic/gh/vercel: a GitHub account's picture, for Tech Hub's icons.
// Owner only, one host, and only a valid account name.

export const maxDuration = 30;

export async function GET(_: Request, { params }: { params: Promise<{ owner: string }> }) {
  await requireOwner();
  const { owner } = await params;
  if (!isOwnerName(owner)) return new Response(null, { status: 404 });
  return serveImage(`https://github.com/${owner}.png?size=240`, 240);
}
