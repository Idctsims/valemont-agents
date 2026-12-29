import Link from "next/link";

import type { Word } from "@/lib/arsenal/types";
import type { FeedStory } from "@/lib/feed/types";
import { countLabel } from "@/lib/goals/types";
import { money } from "@/lib/betting/my-bets";
import type { TodayRow } from "@/lib/ventures/types";
import { dueLabel } from "@/lib/ventures/types";

// The wall under the sky. Each tile is one thing and one tap; a tile with
// nothing to say is not drawn, and the wall closes up around it.

export function MoveTile({ text, big }: { text: string; big: boolean }) {
  return (
    <Link href="/brief" data-testid="tile-move" className={`tile tile-brass ${big ? "tile-wide tile-tall" : ""}`}>
      <span className="text-sm">Your one move</span>
      <span className={`font-display ${big ? "tile-huge" : "tile-small"}`}>{text}</span>
    </Link>
  );
}

export function WordTile({ word }: { word: Word }) {
  return (
    <Link href="/arsenal" data-testid="tile-word" className="tile tile-wide tile-gold">
      <span className="text-sm">Power word</span>
      <span>
        <span className="tile-word font-display">{word.lemma}</span>
        <span className="line-clamp-2 text-sm">{word.meaning}</span>
      </span>
    </Link>
  );
}

export function PosterTile({ href, poster, name, line }: { href: string; poster: string; name: string; line: string }) {
  return (
    <Link href={href} data-testid="tile-title" className="tile tile-tall tile-poster">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={poster} alt="" loading="lazy" />
      <span className="tile-shade">
        <span className="block font-display text-xl">{name}</span>
        <span className="block text-sm">{line}</span>
      </span>
    </Link>
  );
}

export function GoalsTile({ done, held }: { done: number; held: number }) {
  return (
    <Link href="/goals" data-testid="tile-goals" className="tile tile-goals">
      <span className="text-sm">This week</span>
      {held === 0 ? (
        <span className="tile-small font-display">No goals yet. Add the first one</span>
      ) : (
        <span>
          <span className="tile-word font-display">{done} of {held}</span>
          <span className="sr-only">{countLabel(done, held)}</span>
          <span aria-hidden className="tile-floors">
            {Array.from({ length: held }, (_, i) => <i key={i} className={i < done ? "lit" : ""} />)}
          </span>
        </span>
      )}
    </Link>
  );
}

export function DueTile({ rows, today }: { rows: TodayRow[]; today: string }) {
  const first = rows[0];
  if (!first) return null;
  return (
    <Link href={`/ventures/${first.venture_slug}`} data-testid="venture-today" className="tile tile-due">
      <span className="text-sm">{dueLabel(first.due_on, today).replace(" · ", ", ")}</span>
      <span className="tile-small font-display">{first.label}</span>
      <span className="truncate text-sm text-text-muted">{rows.length > 1 ? `${first.venture_name}, and ${rows.length - 1} more` : first.venture_name}</span>
    </Link>
  );
}

export function ParlaysTile({ at }: { at: string }) {
  return (
    <Link href="/betting/parlays" data-testid="tile-parlays" className="tile tile-green">
      <span className="text-sm">Parlays, paper</span>
      <span className="tile-small font-display">New tickets land at {at}</span>
    </Link>
  );
}

export function NewsTile({ story, full }: { story: FeedStory; full?: boolean }) {
  return (
    <a href={story.url} target="_blank" rel="noopener noreferrer" data-testid="tile-news" className={`tile tile-wide tile-ink ${full ? "tile-full" : ""}`}>
      <span className="truncate text-sm">{story.sourceName}</span>
      <span className="line-clamp-4 font-display text-2xl">{story.title}</span>
    </a>
  );
}

/** What the owner's real open bets are worth, and how that moved tonight. */
export function BetsTile({ worth, put, points }: { worth: number; put: number; points: { t: number; v: number }[] }) {
  const w = 1000;
  const h = 200;
  const path = (() => {
    if (points.length < 2) return null;
    const t0 = points[0].t;
    const t1 = points[points.length - 1].t;
    const top = Math.max(put, ...points.map((p) => p.v)) * 1.08 || 1;
    return points.map((p, i) => `${i ? "L" : "M"}${(((p.t - t0) / Math.max(1, t1 - t0)) * w).toFixed(1)} ${(h - (p.v / top) * h).toFixed(1)}`).join("");
  })();
  const up = worth >= put;
  return (
    <Link href="/betting/mybets" data-testid="tile-bets" className={`tile tile-wide tile-tall tile-bets ${up ? "is-up" : "is-down"}`}>
      <span>
        <span className="tile-worth font-display">{money(worth)}</span>
        <span className="block text-sm">Your bets right now. You put in {money(put)}.</span>
      </span>
      {path && (
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
          <path d={`${path}L${w} ${h}L0 ${h}Z`} className="wash" />
          <path d={path} className="line" />
        </svg>
      )}
    </Link>
  );
}
