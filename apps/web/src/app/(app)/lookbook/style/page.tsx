import type { Metadata } from "next";

import { AskWagsFit } from "@/components/fitlab/ask-wags";
import { StyleCard } from "@/components/fitlab/style-card";
import { PageHeader } from "@/components/ui/page-header";
import { requireOwner } from "@/lib/auth";
import { showTests } from "@/lib/fitlab/marker";
import { currentStyleDna, styleReadiness } from "@/lib/fitlab/style";

export const metadata: Metadata = { title: "Style DNA" };

// Style DNA (Fit Lab 6.5, db/100): what your references, Rack and fits say about
// your style. The build and the colour check both lean on it.

export default async function StylePage() {
  await requireOwner();
  const tests = await showTests();
  const [dna, ready] = await Promise.all([currentStyleDna(tests), styleReadiness(tests)]);
  return (
    <>
      <PageHeader label="Lookbook" title="Style DNA" summary="What your references, Rack and fits say about your style. It updates as you save.">
        <div className="mt-4"><AskWagsFit label="Style DNA" /></div>
      </PageHeader>
      <StyleCard dna={dna} ready={ready} />
    </>
  );
}
