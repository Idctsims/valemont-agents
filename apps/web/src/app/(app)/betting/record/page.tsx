import type { Metadata } from "next";
import { headers } from "next/headers";

import { RecordView } from "@/components/betting/record-view";
import { requireOwner } from "@/lib/auth";
import { loadParlayRecord, loadRecordLines } from "@/lib/betting/parlay-data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Betting · Record" };

// The Record (docs/parlays_page.md §3): one cohort (rule version) at a time,
// the newest unless ?cohort= asks for another; cohorts are never pooled.

export default async function RecordPage({ searchParams }: { searchParams: Promise<{ cohort?: string }> }) {
  await requireOwner();
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const supabase = await createClient();
  let rec;
  try {
    rec = await loadParlayRecord(supabase, withTests);
  } catch (e) {
    console.error(`record: ${(e as Error).message}`);
    return <p role="alert" className="bt-empty">The record didn&apos;t load. Try again in a moment.</p>;
  }
  const asked = (await searchParams).cohort;
  const cohort = asked && rec.cohorts.includes(asked) ? asked : rec.cohorts[rec.cohorts.length - 1] ?? "P2.1";
  return <RecordView rec={rec} cohort={cohort} lines={await loadRecordLines(supabase, cohort, withTests)} />;
}
