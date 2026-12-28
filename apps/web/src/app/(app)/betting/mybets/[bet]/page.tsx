import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { MyBetView, WorthChart } from "@/components/betting/my-bet-view";
import { requireOwner } from "@/lib/auth";
import { loadWorth } from "@/lib/betting/bet-worth";
import type { MyBet } from "@/lib/betting/my-bets";
import { loadMyBet } from "@/lib/betting/my-bets-data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Betting · My Bets" };

// One of the owner's real bets, by its Kalshi market ticker.

/** Kalshi's own price history, after the page: a slow answer never holds the bet up. */
async function Worth({ bet, asOf }: { bet: MyBet; asOf: string }) {
  const points = await loadWorth(bet, Math.floor(Date.parse(asOf) / 1000));
  return points && <WorthChart points={points} open={bet.st === "open"} asOf={asOf} />;
}

export default async function MyBetRoute({ params }: { params: Promise<{ bet: string }> }) {
  await requireOwner();
  const ticker = decodeURIComponent((await params).bet);
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  let d;
  try {
    d = await loadMyBet(await createClient(), ticker, withTests);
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
  return <MyBetView d={d} asOf={asOf} worth={<Suspense fallback={null}><Worth bet={d.bet} asOf={asOf} /></Suspense>} />;
}
