import type { Metadata } from "next";

import { headers } from "next/headers";
import Link from "next/link";

import { BoardList } from "@/components/betting/board-list";
import { requireOwner } from "@/lib/auth";
import { asOfLabel, boardHref, claimedFilter, creditsLine, pickSport } from "@/lib/betting/board";
import { loadBoardLive, loadCards, loadCredits, loadSports } from "@/lib/betting/data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Betting" };

// The Board as lists (the approved mock, owner, Dec 29): one sport's games,
// every open Kalshi market for the next ~36 h behind them (db/071, db/083
// kalshi_board_cards). A game opens as its own page. Read-only: nothing bets.

type Params = { sport?: string | string[]; claimed?: string | string[] };

export default async function BettingPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireOwner();
  const supabase = await createClient();
  const params = await searchParams;
  const wanted = Array.isArray(params.sport) ? params.sport[0] : params.sport;
  const want = wanted?.trim().slice(0, 40) || null;
  const claimed = (Array.isArray(params.claimed) ? params.claimed[0] : params.claimed) === "1";
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  // A chip tap names its sport, so its cards load beside the chips instead of
  // after them. Used only if the chips confirm that sport; otherwise (a stale
  // link) the first sport's cards load as before.
  const early = want ? loadCards(supabase, want, withTests).catch(() => null) : Promise.resolve(null);
  const [sports, credits, guessed] = await Promise.all([loadSports(supabase, withTests), loadCredits(supabase), early]);
  const sport = pickSport(sports, want);
  const all = !sport ? [] : sport === want && guessed ? guessed : await loadCards(supabase, sport, withTests);
  // eslint-disable-next-line react-hooks/purity -- a server render: the clock this page was made at
  const now = Math.floor(Date.now() / 1000);
  const live = await loadBoardLive(supabase, all, now);
  const nClaimed = claimedFilter(all, true).length;
  const asof = all.find((c) => c.asof)?.asof;

  if (!sport) {
    return (
      <div className="bt-page">
        <h1 className="mb-4">The board</h1>
        <p data-testid="board-empty" className="bt-empty">
          Nothing on the board yet. It fills at 9:30 AM and 3:30 PM with every Kalshi sports bet for the next day and a half.
        </p>
      </div>
    );
  }
  return (
    <div className="bt-page">
      <BoardList key={sport} cards={claimedFilter(all, claimed)} live={live} sport={sport} now={now}
        none={claimed && all.length > 0 ? "No game here beats the sportsbooks' number right now." : "No games for this sport on the board."}
        chips={
          <nav aria-label="Sport" data-testid="board-sports" className="bt-chips">
            {sports.map((c) => (
              <Link key={c.sport} href={boardHref({ sport: c.sport, kind: null, combo: false, claimed })}
                    data-testid="board-sport-chip" data-sport={c.sport} aria-current={c.sport === sport ? "page" : undefined}>
                {c.sport}
              </Link>
            ))}
          </nav>
        }
        filter={nClaimed > 0 || claimed ? (
          <nav aria-label="Filter" data-testid="board-filter" className="bt-chips">
            <Link href={boardHref({ sport, kind: null, combo: false })} data-testid="filter-all" aria-current={claimed ? undefined : "page"}>All games</Link>
            <Link href={boardHref({ sport, kind: null, combo: false, claimed: true })} data-testid="filter-claimed" aria-current={claimed ? "page" : undefined}>
              With an edge <span>{nClaimed}</span>
            </Link>
          </nav>
        ) : undefined} />
      <footer className="bt-note mt-6 grid gap-1">
        {asof && <p data-testid="board-asof">Kalshi&apos;s prices {asOfLabel(asof)}, before its fee. Tap one to start a parlay.</p>}
        <p data-testid="betting-credits">{creditsLine(credits).replace(" · ", ", ")}</p>
      </footer>
    </div>
  );
}
