"use client";

import { Trophy } from "@phosphor-icons/react";

import { TeamLogo } from "@/components/betting/matchup";
import { asTeam, initials } from "@/components/betting/parlay-card";
import type { BetLeg } from "@/lib/betting/my-bets";
import type { ParlayGame } from "@/lib/betting/parlays";

// One leg as a face (design-mocks/legs-mock.html): the player's photo or the
// team's logo inside a ring that fills as the leg gets there.

/** miss: it lost the bet. gone: it missed, and the bet didn't lose by it. */
export type Tone = "hit" | "miss" | "gone" | "play" | "later";

const RING: Record<Tone, string> = { hit: "stroke-hit", miss: "stroke-danger", gone: "stroke-text-muted", play: "stroke-accent-ink", later: "stroke-surface-3" };
const BADGE: Partial<Record<Tone, string>> = { hit: "fill-hit", miss: "fill-danger", gone: "fill-text-muted" };
const ROUND = 2 * Math.PI * 18.5;

function Picture({ leg, game, img }: { leg?: BetLeg; game?: ParlayGame; img?: string }) {
  if (!leg) return null;
  const words = (
    <svg viewBox="0 0 40 40" className="absolute inset-0 size-full">
      <text x="20" y="25.5" textAnchor="middle" className="fill-text-muted text-base font-semibold">{leg.who ? initials(leg.who) : ""}</text>
    </svg>
  );
  if (leg.kind === "prop" && leg.who) {
    return (
      <>
        {words}
        {/* eslint-disable-next-line @next/next/no-img-element -- ESPN's CDN headshot, sized here */}
        {img && <img src={img} alt="" loading="lazy" className="absolute inset-0 size-full bg-surface-2 object-cover object-top" />}
      </>
    );
  }
  const away = asTeam(game?.away, false), home = asTeam(game?.home, true);
  const mine = leg.sd === "home" ? home : leg.sd === "away" ? away : undefined;
  if (mine?.logo) return <span className="absolute inset-face"><TeamLogo team={mine} size="fill" /></span>;
  if (away?.logo && home?.logo) {
    return (
      <>
        <span className="absolute left-0 top-1/4 size-1/2"><TeamLogo team={away} size="fill" /></span>
        <span className="absolute right-0 top-1/4 size-1/2"><TeamLogo team={home} size="fill" /></span>
      </>
    );
  }
  return leg.who ? words : <Trophy weight="duotone" className="absolute inset-1/4 size-1/2 text-text-muted" />;
}

export function LegFace({ leg, game, img, tone, p = 0, badge = true, fresh = false, colour = false, bright = false, title }: {
  leg?: BetLeg; game?: ParlayGame; img?: string; tone: Tone;
  /** How far along it is, 0 to 1, while it plays. */
  p?: number;
  badge?: boolean;
  /** It landed while the page was open. */
  fresh?: boolean;
  /** Keep a missed leg in colour: on the graph the ring alone says which way it went. */
  colour?: boolean;
  /** Keep a leg still to come in colour: its ticket is a plan, not a race. */
  bright?: boolean;
  title?: string;
}) {
  const full = tone === "play" ? Math.min(1, Math.max(0, p)) : tone === "later" ? 0 : 1;
  const mark = badge ? BADGE[tone] : undefined;
  return (
    <span aria-hidden data-testid="leg-face" data-tone={tone} title={title} className="relative block aspect-square w-full">
      <span className={`absolute inset-face overflow-hidden rounded-pill bg-surface-2 ${tone === "later" ? (bright ? "" : "opacity-45 grayscale") : (tone === "miss" || tone === "gone") && !colour ? "opacity-60 grayscale" : ""}`}>
        <Picture leg={leg} game={game} img={img} />
      </span>
      <svg viewBox="0 0 40 40" className="absolute inset-0 size-full overflow-visible">
        <circle cx="20" cy="20" r="18.5" fill="none" strokeWidth="3" className="stroke-surface-3" />
        {full > 0 && (
          <circle cx="20" cy="20" r="18.5" fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(full * ROUND).toFixed(1)} 200`}
                  className={`turn-up motion-card transition-all ${RING[tone]}`} />
        )}
        {mark && (
          <g transform="translate(33 33)">
            <g className={fresh ? "animate-pop" : undefined}>
              <circle r="7.5" strokeWidth="2" className={`stroke-surface ${mark}`} />
              <path d={tone === "hit" ? "m-2.9 .2 2 2.1 3.9-4.4" : "M-2.3-2.3 2.3 2.3M2.3-2.3-2.3 2.3"} fill="none" strokeWidth="1.9"
                    strokeLinecap="round" strokeLinejoin="round" className="stroke-bg" />
            </g>
          </g>
        )}
      </svg>
    </span>
  );
}
