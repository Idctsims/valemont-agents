import type { Metadata } from "next";
import { headers } from "next/headers";

import { MyBetsView } from "@/components/betting/my-bets-view";
import { requireOwner } from "@/lib/auth";
import { asLimit, asShow } from "@/lib/betting/my-bets";
import { loadAlertStep, loadMyBets, loadNight, loadTonight } from "@/lib/betting/my-bets-data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Betting · My Bets" };

// My Bets (db/111): the owner's real Kalshi bets, read by the worker with the
// view-only key. This page only shows them. Never blended with the paper
// tickets (CLAUDE.md §1).

const one = (x: string | string[] | undefined) => (Array.isArray(x) ? x[0] : x);

export default async function MyBetsRoute({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const q = await searchParams;
  const show = asShow(one(q.show)), limit = asLimit(one(q.n));
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  let page, night, alerts, tonight;
  try {
    const supabase = await createClient();
    [page, night, alerts, tonight] = await Promise.all([
      loadMyBets(supabase, withTests, show, limit), loadNight(supabase, withTests), loadAlertStep(supabase, withTests),
      loadTonight(supabase, withTests),
    ]);
  } catch (e) {
    console.error(`my bets: ${(e as Error).message}`);
    return (
      <p role="alert" data-testid="my-bets-error" className="max-w-measure border-t border-border pt-4 text-lg text-text">
        Your bets didn&apos;t load. Try again in a moment.
      </p>
    );
  }
  return <MyBetsView page={page} night={night} tonight={tonight?.tonight ?? null} lost={tonight?.lost ?? []} alerts={alerts} show={show} limit={limit} />;
}
