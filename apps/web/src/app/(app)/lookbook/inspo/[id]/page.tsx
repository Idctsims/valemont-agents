import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { InspoViewer } from "@/components/fitlab/inspo-viewer";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { extractionDetail } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Inspo" };

// One shared image's items (Fit Lab Phase 6.1, db/096).

export default async function InspoDetailPage({ params }: PageProps<"/lookbook/inspo/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const detail = await extractionDetail(id, await showTests());
  if (!detail) notFound();
  const when = new Date(detail.created_at).toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago",
  });
  return (
    <>
      <PageHeader
        label="Inspo"
        title={detail.items.length === 1 ? "1 item found" : `${detail.items.length} items found`}
        summary={`Shared ${when}. Tap a box or a chip to see what was read from it.`}
      />
      <InspoViewer detail={detail} />
      <p className="mt-10">
        <Link href="/lookbook/inspo" className="tap inline-flex items-center text-sm text-accent underline underline-offset-4">
          All Inspo
        </Link>
      </p>
    </>
  );
}
