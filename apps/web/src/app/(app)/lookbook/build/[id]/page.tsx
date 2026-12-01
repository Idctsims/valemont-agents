import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AskWagsFit } from "@/components/fitlab/ask-wags";
import { BuildRows } from "@/components/fitlab/build-rows";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { buildView } from "@/lib/fitlab/builds";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Build a fit" };

// A fit built from a reference (Fit Lab 6.5, db/100): each piece of the look
// matched to your Rack, or offered to the finder.

export default async function BuildPage({ params }: PageProps<"/lookbook/build/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const view = await buildView(id, await showTests());
  if (!view) notFound();
  const matched = view.rows.filter((r) => r.model.pieceId !== null).length;
  return (
    <>
      <PageHeader
        label="Fit Lab"
        title="Build a fit"
        summary={`${view.rows.length === 1 ? "1 piece" : `${view.rows.length} pieces`} in this look; ${matched} matched to your Rack. Switch any of them, leave one out, or find one to buy.`}
      >
        <div className="mt-4"><AskWagsFit label="Build a fit" /></div>
      </PageHeader>
      {view.rows.length === 0 ? (
        <p className="text-sm text-text-muted">No clothing in this image to build from.</p>
      ) : (
        <BuildRows view={view} />
      )}
      <p className="mt-10">
        <Link href={`/lookbook/inspo/${view.extractionId}`} className="tap inline-flex items-center text-sm text-accent underline underline-offset-4">
          Back to the reference
        </Link>
      </p>
    </>
  );
}
