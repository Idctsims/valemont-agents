import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { MyBetView, WorthChart } from "@/components/betting/my-bet-view";
import { requireOwner } from "@/lib/auth";
import { loadWorth } from "@/lib/betting/bet-worth";
import type { BetDetail } from "@/lib/betting/my-bets";
import { loadMyBet, loadNight, loadTracked } from "@/lib/betting/my-bets-data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Betting · My Bets" };

// One of the owner's real bets, by its Kalshi market ticker.

/** The worker's own record of it, else Kalshi's price history; after the page, so a slow answer never holds the bet up. */
async function Worth({ d, asOf, withTests }: { d: BetDetail; asOf: string; withTests: boolean }) {
  const now = Math.floor(Date.parse(asOf) / 1000);
  const tracked = await loadTracked(await createClient(), d, withTests, now);
  const points = tracked?.points ?? await loadWorth(d.bet, now);
  return points && <WorthChart d={d} points={points} plays={tracked?.plays ?? []} asOf={asOf} tracked={!!tracked} />;
}

export default async function MyBetRoute({ params }: { params: Promise<{ bet: string }> }) {
  await requireOwner();
  const ticker = decodeURIComponent((await params).bet);
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  let d, night;
  try {
    const supabase = await createClient();
    [d, night] = await Promise.all([loadMyBet(supabase, ticker, withTests), loadNight(supabase, withTests)]);
  } catch (e) {
    console.error(`my bets: ${(e as Error).message}`);
    return (
      <p role="alert" data-testid="my-bets-error" className="max-w-measure border-t border-border pt-4 text-lg text-text">
        This bet didn&apos;t load. Try again in a moment.
      </p>
    );
  }
  if (!d) notFound();
  const asOf = new Date().toISOString();
  return <MyBetView d={d} night={night} asOf={asOf} worth={<Suspense fallback={d.bet.st === "open" ? <div aria-hidden className="h-graph" /> : null}><Worth d={d} asOf={asOf} withTests={withTests} /></Suspense>} />;
}
