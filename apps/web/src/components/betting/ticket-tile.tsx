"use client";

import { LegFace, type Tone } from "@/components/betting/leg-face";
import { startText } from "@/components/betting/parlay-card";
import type { BetLeg } from "@/lib/betting/my-bets";
import {
  TIER_NAME, firstStart, inferLeg, legGame, legKey, legLive, legWords, multiplier, normName, stage, tally,
  type GameLive, type LegLive, type ParlayGame, type ParlayLeg, type ParlayTicket,
} from "@/lib/betting/parlays";

// A ticket on the Parlays page (the approved mock, owner, Dec 29): what $10
// wins, its legs as faces, the first three in words. Tapping it opens the
// ticket. Practice tickets: nothing here bets.

export type LegNow = { leg: ParlayLeg; game?: ParlayGame; live?: GameLive; st: LegLive; tone: Tone; p: number; img?: string };

export function legsNow(t: ParlayTicket, games: Record<string, ParlayGame>, live: Record<string, GameLive>, now: number): LegNow[] {
  return t.legs.map((raw) => {
    const key = legKey(raw), game = legGame(raw, games, live), at = key ? live[key] : undefined;
    const leg = inferLeg(raw, game), st = legLive(leg, game, at, now);
    const tone: Tone = st.state === "hit" || st.state === "cleared" ? "hit" : st.state === "miss" || st.state === "busted" ? "miss"
      : st.state === "settled" ? "gone" : st.state === "pre" ? "later" : "play";
    return { leg, game, live: at, st, tone, p: st.now !== undefined && st.target ? Math.min(1, st.now / st.target) : 0,
             img: leg.who ? at?.players[normName(leg.who)]?.img : undefined };
  });
}

export function winText(t: Pick<ParlayTicket, "stake" | "pays">, stake = 10): string {
  return `$${stake} to win $${Math.floor(stake * multiplier(t) + 1e-9).toLocaleString("en-US")}`;
}

export const whereText = (t: Pick<ParlayTicket, "scope" | "sport">) => (t.scope === "cross_sport" ? "Mixed sports" : t.sport ?? "");

/** "Jalen Suggs 15+ pts", "Orlando wins". */
function oneLine({ leg, game }: LegNow): string {
  const w = legWords(leg, game);
  if (leg.kind !== "prop" || !w.detail) return w.title;
  return `${w.title} ${w.detail[0].toLowerCase()}${w.detail.slice(1)}`;
}

/** The corner of the card: how it ended, what is playing, or when it starts. */
function Corner({ t, legs, now }: { t: ParlayTicket; legs: LegNow[]; now: number }) {
  if (t.outcome || t.lost) {
    return (
      <span data-testid="parlay-result" data-early={!t.outcome && t.lost ? "true" : undefined}>
        {t.outcome === "hit" ? "Hit" : t.outcome === "partial" ? "Partly hit" : "Missed"}
      </span>
    );
  }
  const { cleared, out } = tally(legs.map((l) => l.st));
  if (stage(t, now) === "pre") {
    const next = firstStart(t, now);
    return <span>{next ? startText(next, now) : ""}</span>;
  }
  const on = new Set(legs.filter((l) => l.live?.state === "in" && l.leg.res === undefined).map((l) => legKey(l.leg))).size;
  return (
    <span data-testid="parlay-now">
      {on > 0 && <i aria-hidden className="bt-dot" />}
      {out ? "A leg missed" : `${cleared} of ${t.legs.length} in${on ? `, ${on} on now` : ""}`}
    </span>
  );
}

export function TicketTile({ t, games, live, now, placed = false, onOpen, pick }: {
  t: ParlayTicket;
  games: Record<string, ParlayGame>;
  live: Record<string, GameLive>;
  now: number;
  /** The owner marked it placed on Kalshi (db/104). */
  placed?: boolean;
  onOpen: (id: number) => void;
  /** Picking tickets to share: the card is a checkbox. */
  pick?: { checked: boolean; onToggle: () => void };
}) {
  const legs = legsNow(t, games, live, now);
  const where = whereText(t), name = `${TIER_NAME[t.tier]}, ${where}, ${winText(t)}`;
  return (
    <article data-testid="parlay-ticket" data-id={t.id} data-tier={t.tier} data-stage={stage(t, now)} data-outcome={t.outcome ?? ""}
             data-lost={t.outcome === "miss" || t.lost ? "" : undefined} aria-label={name} className="bt-ticket">
      <header>
        <span>{TIER_NAME[t.tier]}{placed && <span data-testid="parlay-placed">, placed on Kalshi</span>}</span>
        <Corner t={t} legs={legs} now={now} />
      </header>
      <h3 className="bt-serif" data-testid="parlay-win">
        {pick ? winText(t) : <button type="button" data-testid="parlay-details-open" onClick={() => onOpen(t.id)}>{winText(t)}</button>}
      </h3>
      <div className="bt-faces">
        {legs.slice(0, 6).map((l, i) => (
          <span key={i}><LegFace leg={l.leg as BetLeg} game={l.game} img={l.img} tone={l.tone} p={l.p} bright /></span>
        ))}
        {legs.length > 6 && <em>+{legs.length - 6}</em>}
      </div>
      <ul>{legs.slice(0, 3).map((l, i) => <li key={i}>{oneLine(l)}</li>)}</ul>
      <footer><span>{where}, {t.legs.length} legs</span><span>{pick ? "" : "See it"}</span></footer>
      {pick && (
        <label className="bt-pick">
          <input type="checkbox" data-testid="parlay-pick" checked={pick.checked} onChange={pick.onToggle} aria-label={`Pick ${name}`} />
        </label>
      )}
    </article>
  );
}

/** One bar a leg: green in, red missed, filling while it plays. */
export function Segs({ legs }: { legs: LegNow[] }) {
  const { cleared, out } = tally(legs.map((l) => l.st));
  return (
    <div className="bt-segs" role="img" data-testid="parlay-segs"
         aria-label={`${cleared} of ${legs.length} legs in${out ? `, ${out} missed` : ""}`}>
      {legs.map((l, i) => (
        <i key={i} data-tone={l.tone} style={l.tone === "play" ? ({ "--v": `${Math.round(l.p * 100)}%` } as React.CSSProperties) : undefined} />
      ))}
    </div>
  );
}
