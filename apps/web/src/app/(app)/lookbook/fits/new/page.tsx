import type { Metadata } from "next";

import { FitBoard } from "@/components/fitlab/fit-board";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { boardStartFromBuild } from "@/lib/fitlab/builds";
import { boardPalette, inspoImage } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "New fit" };

// A new fit on the board (Fit Lab 6.3), or one laid out from a build (6.5,
// ?build=), or an empty one beside an Inspo image (db/107, ?inspo=). From a
// build or an Inspo image the look sits beside the table to compare against.

const id = (v: unknown) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

export default async function NewFitPage({ searchParams }: PageProps<"/lookbook/fits/new">) {
  await requireOwner();
  const tests = await showTests();
  const sp = await searchParams;
  const build = id(sp.build);
  const inspoId = build === null ? id(sp.inspo) : null;
  const [palette, fromBuild, inspo] = await Promise.all([
    boardPalette(tests),
    build !== null ? boardStartFromBuild(build, tests) : Promise.resolve(null),
    inspoId !== null ? inspoImage(inspoId, tests) : Promise.resolve(null),
  ]);
  const start = fromBuild ?? (inspo ? { fitId: null, name: "", occasion: [], season: [], layout: [], background: "surface-2" as const, inspo } : null);
  const comparing = !!start?.inspo;
  return (
    <>
      <LookbookHeader title={comparing ? "Compare a fit" : "New fit"}
                      summary={comparing ? "Your take on the look, beside it. Lay pieces from your Rack on the table, then save."
                        : "Lay pieces from your Rack on the table, then save."} />
      <FitBoard palette={palette} start={start} />
    </>
  );
}
