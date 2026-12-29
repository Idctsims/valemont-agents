import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";

import { PropsView } from "@/components/betting/props-view";
import { requireOwner } from "@/lib/auth";
import { pickSport } from "@/lib/betting/board";
import { loadSingles, loadSports } from "@/lib/betting/data";
import { parseSingles, singlesHref } from "@/lib/betting/singles";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Betting · Props" };

// The Props tab (owner, Nov 25; docs/props_tab.md): every single on the board
// for one sport, YES and NO sides, games not yet started, in three price tiers
// (Safer 60-85c, Mid 30-60c, Lotto 5-30c), read through db/093's
// kalshi_singles. Opens on players; game lines are one tap. A side goes into the slip,
// which prices sides from any games and sports as one combo. Paper: nothing bets.

export default async function PropsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwner();
  const supabase = await createClient();
  const q = parseSingles(await searchParams);
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const sports = await loadSports(supabase, withTests);
  const sport = pickSport(sports, q.sport ?? null);
  let page = null;
  let failed = false;
  if (sport) {
    try {
      page = await loadSingles(supabase, sport, q, withTests);
    } catch (e) {
      console.error(`props: ${(e as Error).message}`);
      failed = true;
    }
  }

  const chips = sports.length > 0 && (
    <nav aria-label="Sport" data-testid="props-sports" className="bt-chips">
      {sports.map((c) => (
        <Link key={c.sport} href={singlesHref(q, { sport: c.sport, q: undefined })}
              data-testid="props-sport-chip" data-sport={c.sport} aria-current={c.sport === sport ? "page" : undefined}>
          {c.sport}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="bt-page" data-testid="props-page" data-sport={sport ?? ""}>
      {sport && page && !failed ? (
        <PropsView key={singlesHref({ ...q, sport })} sport={sport} q={{ ...q, sport }} page={page} chips={chips} />
      ) : (
        <>
          <h1 className="mb-4">Player props</h1>
          {chips}
          {!sport ? (
            <p data-testid="props-empty" className="bt-empty">
              Nothing on the board yet. It fills at 9:30 AM and 3:30 PM with every Kalshi sports bet for the next day and a half.
            </p>
          ) : (
            <p role="alert" data-testid="props-error" className="bt-empty">The props didn&apos;t load. Try again in a moment.</p>
          )}
        </>
      )}
    </div>
  );
}
