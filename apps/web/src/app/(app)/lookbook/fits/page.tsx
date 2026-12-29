import type { Metadata } from "next";

import { FitsFront, type FitsSearch } from "@/components/fitlab/fits-front";
import { requireOwner } from "@/lib/auth";
import { latestVerdicts } from "@/lib/fitlab/colour-checks";
import { fitList } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Fits" };

// Fits (Fit Lab 6.3, db/099; on the bed since the redesign, Dec 29): every
// saved fit as its latest version. Filters are links (?tag=, ?season=,
// ?archived=1).

export default async function FitsPage({ searchParams }: PageProps<"/lookbook/fits">) {
  await requireOwner();
  const sp = (await searchParams) as FitsSearch;
  const tests = await showTests();
  const { fits, pieces } = await fitList(tests);
  const verdicts = await latestVerdicts(fits.map((f) => ({ id: f.id, version: f.latest.version })), tests);
  return <FitsFront fits={fits} pieces={pieces} verdicts={Object.fromEntries(verdicts)} cur={{ tag: sp.tag, season: sp.season, archived: sp.archived }} />;
}
