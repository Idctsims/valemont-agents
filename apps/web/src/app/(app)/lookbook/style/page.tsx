import type { Metadata } from "next";

import { AskWagsFit } from "@/components/fitlab/ask-wags";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { SizeTape, StyleCard } from "@/components/fitlab/style-card";
import { requireOwner } from "@/lib/auth";
import { profileVersions } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";
import { currentStyleDna, styleReadiness } from "@/lib/fitlab/style";

export const metadata: Metadata = { title: "Style DNA" };

// Style DNA (Fit Lab 6.5, db/100; the redesign): what your references, Rack
// and fits say about your style, and your sizes beneath it.

export default async function StylePage() {
  await requireOwner();
  const tests = await showTests();
  const [dna, ready, [profile]] = await Promise.all([currentStyleDna(tests), styleReadiness(tests), profileVersions(tests, 1)]);
  return (
    <>
      <LookbookHeader title="Style DNA" summary="What your references, Rack and fits say about you. It updates about 20 minutes after you save something.">
        <AskWagsFit label="Style DNA" />
      </LookbookHeader>
      <StyleCard dna={dna} ready={ready} />
      {profile && <SizeTape profile={profile.profile} version={profile.version} />}
    </>
  );
}
