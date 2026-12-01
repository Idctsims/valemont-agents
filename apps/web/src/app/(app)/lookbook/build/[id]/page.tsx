import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AskWagsFit } from "@/components/fitlab/ask-wags";
import { BuildRows } from "@/components/fitlab/build-rows";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { buildView } from "@/lib/fitlab/builds";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Build this look" };

// A fit built from a reference (Fit Lab 6.5, db/100; the redesign, Dec 1):
// each piece of the look matched to your Rack, or offered to the finder.

export default async function BuildPage({ params }: PageProps<"/lookbook/build/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const view = await buildView(id, await showTests());
  if (!view) notFound();
  const n = view.rows.length;
  const matched = view.rows.filter((r) => r.model.pieceId !== null).length;
  const summary = n === 0 ? "No clothing in this image to build from."
    : `${n === 1 ? "One piece" : `${n} pieces`} in the reference. ${matched === n ? "All on your Rack." : `${matched} on your Rack; ${n - matched} you can find.`}`;
  return (
    <>
      <LookbookHeader title="Build this look" summary={summary}>
        <AskWagsFit label="Build this look" />
      </LookbookHeader>
      {n > 0 && <BuildRows view={view} />}
    </>
  );
}
