"use client";

import { useState } from "react";

import { LegFace, type Tone } from "@/components/betting/leg-face";
import { photoOf } from "@/lib/betting/live-bets";
import { legLine, type BetDetail, type BetLeg, type standing } from "@/lib/betting/my-bets";
import { inferLeg, legGame, normName, type GameLive, type LegLive } from "@/lib/betting/parlays";

// A bet's legs as faces (design-mocks/legs-mock.html, legs-55-mock.html). Up to 20:
// everyone. Past 20 a card shows who's left: what hit in a pile, what is playing
// big, what is to come small. A bet's own page always shows everyone.

export type FaceItem = { key: string; leg?: BetLeg; tone: Tone; p?: number };
const keyOf = (l: BetLeg) => `${l.m}:${l.side}`;

/** An open bet's legs: in, playing (the surest first), to come, neither, missed. */
export function openFaces(s: ReturnType<typeof standing>): FaceItem[] {
  const good = (x: LegLive) => x.state === "hit" || x.state === "cleared", bad = (x: LegLive) => x.state === "miss" || x.state === "busted";
  const over = (f: (x: LegLive) => boolean, tone: Tone) => s.over.filter(([, x]) => f(x)).map(([leg]) => ({ key: keyOf(leg), leg, tone }));
  return [
    ...over(good, "hit"),
    ...s.playing.map(([leg, x]) => ({ key: keyOf(leg), leg, tone: "play" as const, p: x.now !== undefined && x.target ? x.now / x.target : 0 })).reverse(),
    ...s.later.map(([leg]) => ({ key: keyOf(leg), leg, tone: "later" as const })),
    ...over((x) => !good(x) && !bad(x), "later"),
    ...over(bad, "miss"),
  ];
}

/** A finished bet's legs. lost: the misses are what lost it. */
export function doneFaces(legs: BetLeg[], lost: boolean): FaceItem[] {
  const some = (f: (l: BetLeg) => boolean, tone: Tone) => legs.filter(f).map((leg) => ({ key: keyOf(leg), leg, tone }));
  return [...some((l) => l.res === 1, "hit"), ...some((l) => l.res !== 1 && l.res !== 0, "later"), ...some((l) => l.res === 0, lost ? "miss" : "gone")];
}

/** The same places before the legs themselves have been read. */
export function blankFaces(n: number, hit: number, missed: number, lost: boolean): FaceItem[] {
  return Array.from({ length: n }, (_, i) => ({ key: `blank-${i}`, tone: i < hit ? "hit" : i >= n - missed ? (lost ? "miss" : "gone") : "later" }));
}

type Who = { d?: BetDetail; live: Record<string, GameLive> };

export function ItemFace({ item, d, live, badge, fresh }: { item: FaceItem; badge?: boolean; fresh?: boolean } & Who) {
  const game = item.leg && d && legGame(item.leg, d.games, live);
  const leg = item.leg && (inferLeg(item.leg, game) as BetLeg);
  return <LegFace leg={leg} game={game} img={leg && photoOf(leg, live, normName)} tone={item.tone} p={item.p} badge={badge} fresh={fresh}
                  title={leg && [legLine(leg, game).title, legLine(leg, game).detail].filter(Boolean).join(", ")} />;
}

const PILE = 7, WATCH = 16, BIG = 20;

function Pile({ items, fresh, small, ...who }: { items: FaceItem[]; fresh: (i: FaceItem) => boolean; small?: boolean } & Who) {
  return (
    <span className="flex">
      {items.map((i, n) => (
        <span key={i.key} className={`${small ? "w-7" : "w-8.5"} shrink-0 rounded-pill bg-surface ring-2 ring-surface ${n ? "-ml-2.75" : ""} ${fresh(i) ? "animate-slide-in" : ""}`}>
          <ItemFace item={i} badge={false} {...who} />
        </span>
      ))}
    </span>
  );
}

export function LegFaces({ items, label, all = false, ready = true, d, live }: {
  items: FaceItem[]; label: string;
  /** Every leg, however many: a bet's own page. */
  all?: boolean;
  /** The live counts have come: what lands after this is news. */
  ready?: boolean;
} & Who) {
  const hits = items.filter((i) => i.tone === "hit");
  const [known, setKnown] = useState<Set<string> | null>(null);
  if (ready && known === null) setKnown(new Set(hits.map((i) => i.key)));
  const fresh = (i: FaceItem) => i.tone === "hit" && known !== null && !known.has(i.key);
  const who = { d, live };
  if (all || items.length <= BIG) {
    const n = items.length, cols = n <= 10 ? Math.max(n, 1) : n <= BIG ? Math.ceil(n / 2) : 11;
    return (
      <div role="img" aria-label={label} data-testid="leg-faces" data-n={n} className="grid grid-faces gap-x-1.25 gap-y-1.75" style={{ "--vm-cols": cols } as React.CSSProperties}>
        {items.map((i) => <ItemFace key={i.key} item={i} fresh={fresh(i)} {...who} />)}
      </div>
    );
  }
  const playing = items.filter((i) => i.tone === "play"), later = items.filter((i) => i.tone === "later");
  const missed = items.filter((i) => i.tone === "miss" || i.tone === "gone");
  // Those most likely to lose it, and how many more are on.
  const watch = playing.slice(-WATCH), more = playing.length - watch.length;
  return (
    <div role="img" aria-label={label} data-testid="leg-faces" data-n={items.length} className="flex flex-col gap-3">
      {hits.length > 0 && (
        <div className="flex items-center gap-3">
          <Pile items={hits.slice(-PILE)} fresh={fresh} {...who} />
          <span className="whitespace-nowrap rounded-pill bg-hit px-3 py-1 text-sm font-semibold text-bg">{hits.length} in</span>
        </div>
      )}
      {watch.length > 0 && (
        <div className="grid grid-faces gap-x-1.25 gap-y-1.75" style={{ "--vm-cols": 8 } as React.CSSProperties}>
          {watch.map((i) => <ItemFace key={i.key} item={i} {...who} />)}
        </div>
      )}
      {more > 0 && <span className="text-sm text-text-muted">+{more} more playing</span>}
      {[{ x: missed, say: "missed" }, { x: later, say: "to come" }].map(({ x, say }) => x.length > 0 && (
        <div key={say} className="flex items-center gap-3 text-sm text-text-muted">
          <Pile items={x.slice(0, PILE)} fresh={() => false} small {...who} />{x.length} {say}
        </div>
      ))}
    </div>
  );
}
