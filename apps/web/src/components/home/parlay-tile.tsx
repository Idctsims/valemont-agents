"use client";

import Link from "next/link";

import { LegFace } from "@/components/betting/leg-face";
import { legsNow, whereText, winText } from "@/components/betting/ticket-tile";
import type { HomeTicket } from "@/lib/betting/home-ticket";
import type { BetLeg } from "@/lib/betting/my-bets";
import { TIER_NAME, tally } from "@/lib/betting/parlays";
import { hourAt } from "@/lib/home/day";

const FACES = 5;

/** One of today's practice tickets, or when the next ones land. */
export function ParlayTile({ found, now }: { found: HomeTicket | null; now: number }) {
  if (!found) {
    const h = hourAt(now * 1000);
    return (
      <Link href="/betting/parlays" data-testid="tile-parlays" className="tile tile-wide tile-ticket">
        <span className="ticket-main">
          <span className="text-sm">Practice parlays</span>
          <span className="tile-small font-display">New tickets land at {h >= 10.75 && h < 16.75 ? "4:45" : "10:45"}</span>
        </span>
      </Link>
    );
  }
  const { t, games, live, open } = found;
  const legs = legsNow(t, games, live, now);
  const { cleared } = tally(legs.map((l) => l.st));
  // Photos first: they are what the card is for.
  const faces = [...legs].sort((a, b) => Number(!!b.img) - Number(!!a.img)).slice(0, FACES);
  return (
    <Link href="/betting/parlays" data-testid="tile-parlays" data-tier={t.tier} className="tile tile-wide tile-ticket">
      <span className="ticket-main">
        <span className="truncate text-sm">Practice parlay, {TIER_NAME[t.tier]}, {whereText(t)}</span>
        <span className="ticket-win font-display">{winText(t)}</span>
        <span className="ticket-faces">
          {faces.map((l, i) => <span key={i}><LegFace leg={l.leg as BetLeg} game={l.game} img={l.img} tone={l.tone} p={l.p} bright /></span>)}
        </span>
      </span>
      <span className="ticket-stub">
        <b className="font-display">{t.outcome === "hit" ? "Hit" : cleared ? `${cleared}/${legs.length}` : legs.length}</b>
        {t.outcome === "hit" ? `${legs.length} legs` : cleared ? "legs in" : "legs"}
        {open > 1 && <span className="mt-2">{open - 1} more</span>}
      </span>
    </Link>
  );
}
