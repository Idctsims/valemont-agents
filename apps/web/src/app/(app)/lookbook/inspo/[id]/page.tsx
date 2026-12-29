import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { InspoViewer } from "@/components/fitlab/inspo-viewer";
import { ReferenceActions } from "@/components/fitlab/reference-toggle";
import { requireOwner } from "@/lib/auth";
import { buildableItems } from "@/lib/fitlab/build";
import { referenceState } from "@/lib/fitlab/builds";
import { extractionDetail } from "@/lib/fitlab/data";
import { likeIt } from "@/lib/fitlab/design";
import { showTests } from "@/lib/fitlab/marker";
import { rackPieces } from "@/lib/fitlab/rack";

export const metadata: Metadata = { title: "Inspo" };

// One look and the pieces found in it (Fit Lab Phase 6.1, db/096).

export default async function InspoDetailPage({ params }: PageProps<"/lookbook/inspo/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const tests = await showTests();
  const detail = await extractionDetail(id, tests);
  if (!detail) notFound();
  const [ref, pieces] = await Promise.all([referenceState(id, tests), rackPieces(tests)]);
  const like = Object.fromEntries(detail.items.map((i) => {
    const p = likeIt(i, pieces);
    return [i.id, p && { id: p.id, status: p.status, title: p.title ?? p.category }];
  }));
  return (
    <InspoViewer detail={detail} like={like}>
      <ReferenceActions extractionId={id} inboxItemId={ref.inboxItemId} isRef={ref.isRef} latestBuild={ref.latestBuild}
                        buildable={buildableItems(detail.items).length} stored={detail.stored} />
    </InspoViewer>
  );
}
