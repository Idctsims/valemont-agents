import type { Metadata } from "next";

import { InspoBoard } from "@/components/fitlab/inspo-board";
import { requireOwner } from "@/lib/auth";
import { referenceExtractionIds } from "@/lib/fitlab/builds";
import { pieceUploadItemIds, recentExtractions, recentSends } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Inspo" };

// Every screenshot added here (6.1b, db/097) or shared through the optional
// Shortcut (6.1, db/096) and what was found in it, newest first. Images still
// being read, stuck or failed are listed first with their status.

// Arriving from Add a screenshot (the Rack, Spaces & Gear): what happens next, in a line.
const HINT: Record<string, string> = {
  rack: "A shop's page or an outfit both work. Give it a minute, open it below, then tap the piece to save it.",
  things: "Give it a minute, open it below, then tap the lamp, chair or gadget to save it.",
};

export default async function InspoPage({ searchParams }: PageProps<"/lookbook/inspo">) {
  await requireOwner();
  const from = ((await searchParams) as { from?: string }).from;
  const tests = await showTests();
  // A Rack piece's own screenshots are product photos, not looks: they live on
  // the piece's page, never here (owner, Dec 2).
  const hide = await pieceUploadItemIds(tests);
  const [done, sends, refs] = await Promise.all([recentExtractions(tests, 30, hide), recentSends(tests, 20, hide), referenceExtractionIds(tests)]);
  const pending = sends.filter((s) => s.kind === "image" && (s.status === "queued" || s.status === "stuck" || s.status === "failed"));
  return <InspoBoard pending={pending} looks={done} refs={refs} hint={(from && HINT[from]) || null} />;
}
