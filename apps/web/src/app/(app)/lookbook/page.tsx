import type { Metadata } from "next";

import { LookbookFront } from "@/components/fitlab/lookbook-front";
import { requireOwner } from "@/lib/auth";
import { pieceUploadItemIds, recentExtractions } from "@/lib/fitlab/data";
import { boardPalette } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "The Lookbook" };

// The Lookbook's front page: the closet (the approved mock, owner, Dec 29).
// ?wear= puts one piece on (the rack's Wear it).

export default async function LookbookPage({ searchParams }: PageProps<"/lookbook">) {
  await requireOwner();
  const tests = await showTests();
  const [pieces, looks] = await Promise.all([
    boardPalette(tests),
    pieceUploadItemIds(tests).then((hide) => recentExtractions(tests, 12, hide)),
  ]);
  const now = new Date();
  const [m, d] = now.toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/Chicago" }).split("/").map(Number);
  const title = `Fit for ${now.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" })}`;
  return <LookbookFront pieces={pieces} looks={looks.filter((l) => l.imageUrl)} day={m * 31 + d} title={title} wearing={Number((await searchParams).wear) || null} />;
}
