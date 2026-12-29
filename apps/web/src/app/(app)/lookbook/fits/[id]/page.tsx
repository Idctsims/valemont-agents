import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { FitView } from "@/components/fitlab/fit-view";
import { requireOwner } from "@/lib/auth";
import { latestColourCheck } from "@/lib/fitlab/colour-checks";
import { fitDetail } from "@/lib/fitlab/fits";
import { showTests } from "@/lib/fitlab/marker";

export const metadata: Metadata = { title: "Fit" };

// One fit (Fit Lab 6.3, db/099): the latest version, or the one ?v= names.

export default async function FitPage({ params, searchParams }: PageProps<"/lookbook/fits/[id]">) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const v = Number(((await searchParams) as { v?: string }).v);
  const tests = await showTests();
  const d = await fitDetail(id, tests, Number.isInteger(v) ? v : undefined);
  if (!d) notFound();
  const colour = await latestColourCheck(id, d.shown.version, tests);
  return <FitView {...d} colour={colour} />;
}
