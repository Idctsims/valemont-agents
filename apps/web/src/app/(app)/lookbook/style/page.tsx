import type { Metadata } from "next";

import { StyleView } from "@/components/fitlab/style-view";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { currentStyleDna, styleReadiness, uniformPhotos } from "@/lib/fitlab/style";

export const metadata: Metadata = { title: "Your style" };

// Your style (Fit Lab 6.5, db/100): what the looks, the rack and the fits say.

export default async function StylePage() {
  await requireOwner();
  const tests = await showTests();
  const [dna, ready] = await Promise.all([currentStyleDna(tests), styleReadiness(tests)]);
  const uniform = dna ? await uniformPhotos(dna, tests) : { photos: {}, finish: null };
  return <StyleView dna={dna} ready={ready} uniform={uniform} />;
}
