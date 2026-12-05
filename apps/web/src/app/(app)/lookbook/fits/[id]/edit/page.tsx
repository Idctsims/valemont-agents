import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { FitBoard } from "@/components/fitlab/fit-board";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { boardPalette, fitDetail } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Edit fit" };

// Editing a fit (Fit Lab 6.3): the latest version on the board; saving makes
// the next version, and the old one stays.

export default async function EditFitPage({ params }: PageProps<"/lookbook/fits/[id]/edit">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const tests = await showTests();
  const [d, palette] = await Promise.all([fitDetail(id, tests), boardPalette(tests)]);
  if (!d) notFound();
  // Archived pieces in the fit stay usable here, though the shelf leaves them out.
  const known = new Set(palette.map((p) => p.id));
  const all = [...palette, ...d.pieces.filter((p) => !known.has(p.id))];
  return (
    <>
      <LookbookHeader title={`Edit ${d.fit.name}`} summary={`Saving makes version ${d.versions[0].version + 1}; version ${d.versions[0].version} stays.`} />
      <FitBoard palette={all} start={{
        fitId: id, name: d.fit.name, occasion: d.fit.occasion, season: d.fit.season,
        layout: d.shown.layout.map(({ slot: _slot, ...p }) => { void _slot; return p; }), background: d.shown.background,
        inspo: d.inspo,
      }} />
    </>
  );
}
