import type { Metadata } from "next";

import { FitBoard } from "@/components/fitlab/fit-board";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { boardPalette } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "New fit" };

// A new fit on the board (Fit Lab 6.3).

export default async function NewFitPage() {
  await requireOwner();
  const palette = await boardPalette(await showTests());
  return (
    <>
      <PageHeader label="Fits" title="New fit" summary="Lay pieces from your Rack on the table, then save." />
      <FitBoard palette={palette} start={null} />
    </>
  );
}
