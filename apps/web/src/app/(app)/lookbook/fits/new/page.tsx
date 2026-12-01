import type { Metadata } from "next";

import { FitBoard } from "@/components/fitlab/fit-board";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { boardStartFromBuild } from "@/lib/fitlab/builds";
import { boardPalette } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "New fit" };

// A new fit on the board (Fit Lab 6.3), or one laid out from a build (6.5, ?build=).

export default async function NewFitPage({ searchParams }: PageProps<"/lookbook/fits/new">) {
  await requireOwner();
  const tests = await showTests();
  const build = Number((await searchParams).build);
  const [palette, start] = await Promise.all([
    boardPalette(tests),
    Number.isSafeInteger(build) && build > 0 ? boardStartFromBuild(build, tests) : Promise.resolve(null),
  ]);
  return (
    <>
      <LookbookHeader title="New fit" summary="Lay pieces from your Rack on the table, then save." />
      <FitBoard palette={palette} start={start} />
    </>
  );
}
