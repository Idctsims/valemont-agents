import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { InspoViewer } from "@/components/fitlab/inspo-viewer";
import { ReferenceActions } from "@/components/fitlab/reference-toggle";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { buildableItems } from "@/lib/fitlab/build";
import { referenceState } from "@/lib/fitlab/builds";
import { extractionDetail } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Inspo" };

// One shared image's items (Fit Lab Phase 6.1, db/096).

export default async function InspoDetailPage({ params }: PageProps<"/lookbook/inspo/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const tests = await showTests();
  const detail = await extractionDetail(id, tests);
  if (!detail) notFound();
  const ref = await referenceState(id, tests);
  const when = new Date(detail.created_at).toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago",
  });
  return (
    <>
      <LookbookHeader
        title={detail.items.length === 1 ? "1 item found" : `${detail.items.length} items found`}
        summary={`Shared ${when}. Tap a box or a chip to see what was read from it.`}
      />
      <ReferenceActions extractionId={id} inboxItemId={ref.inboxItemId} isRef={ref.isRef} latestBuild={ref.latestBuild}
                        buildable={buildableItems(detail.items).length} stored={detail.stored} />
      <InspoViewer detail={detail} />
      <p className="mt-10">
        <Link href="/lookbook/inspo" className="tap inline-flex items-center text-sm text-accent-ink underline underline-offset-4">
          All Inspo
        </Link>
      </p>
    </>
  );
}
