import Link from "next/link";

import { Picture } from "@/components/feed/photo-wall";
import { KindIcon } from "@/components/goals/kind-icon";
import { PlaceArt } from "@/components/ventures/place-art";
import type { Word } from "@/lib/arsenal/types";
import { money } from "@/lib/betting/my-bets";
import type { FeedStory } from "@/lib/feed/types";
import { floorsOf, isDone, litOf } from "@/lib/goals/city";
import { countLabel, holdsSlot, type Goal } from "@/lib/goals/types";
import { placeOf } from "@/lib/ventures/place";
import type { TodayRow } from "@/lib/ventures/types";
import { dueWords } from "@/lib/ventures/types";

// The wall under the sky. Each tile is one thing and one tap, led by its own
// picture: the word itself, the week as a skyline, a photo, a drawing. A tile
// with nothing to say is not drawn, and the wall closes up around it.

/** Long enough to need two rows. */
const LONG = 85;

export function MoveTile({ text, big }: { text: string; big: boolean }) {
  const long = text.length > LONG;
  return (
    <Link href="/brief" data-testid="tile-move" className={`tile tile-brass ${big ? "tile-wide" : ""} ${big && long ? "tile-tall" : ""}`}>
      <span className="tile-wags">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <i aria-hidden><img src="/icons/pages/wags-head.svg" alt="" /></i>
        Your one move
      </span>
      <span className={`font-display ${big && long ? "tile-huge" : big ? "tile-mid" : "tile-small"}`}>{text}</span>
    </Link>
  );
}

/** The word fills the card, however long it is. */
export function WordTile({ word }: { word: Word }) {
  return (
    <Link href="/arsenal" data-testid="tile-word" className="tile tile-wide tile-foil" style={{ "--n": Math.max(5, word.lemma.length) } as React.CSSProperties}>
      <span aria-hidden className="foil-letter font-display">{word.lemma[0]}</span>
      <span className="text-sm">Power word</span>
      <span>
        <span className="foil-word font-display">{word.lemma}</span>
        <span className="foil-means">{word.meaning}</span>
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

const ACROSS = 2;
/** The dark city of a week with nothing in it. */
const EMPTY = [5, 8, 4, 7, 9, 5, 6, 8];

/** The week as its skyline: a building a goal, lit by how far along it is. */
export function GoalsTile({ goals }: { goals: Goal[] }) {
  const mine = goals.filter(holdsSlot);
  const done = mine.filter(isDone).length;
  return (
    <Link href="/goals" data-testid="tile-goals" className="tile tile-wide tile-city">
      <span>
        <span className="block text-sm">Goals this week</span>
        <span className="tile-count font-display">{mine.length ? `${done} of ${mine.length} done` : "Add your first goal"}</span>
        <span className="sr-only">{countLabel(done, mine.length)}</span>
      </span>
      <span aria-hidden className="mini-city">
        {mine.length
          ? mine.map((g) => {
              const n = floorsOf(g) * ACROSS;
              const lit = litOf(g, n);
              return (
                <span key={g.id} className={isDone(g) ? "mini-done" : ""}>
                  <KindIcon title={g.title} area={g.area} size="0.875rem" />
                  <b>{Array.from({ length: n }, (_, i) => <i key={i} className={n - i <= lit ? "lit" : ""} />)}</b>
                </span>
              );
            })
          : EMPTY.map((f, k) => <span key={k}><b>{Array.from({ length: f * ACROSS }, (_, i) => <i key={i} />)}</b></span>)}
      </span>
    </Link>
  );
}

export function DueTile({ rows, today }: { rows: TodayRow[]; today: string }) {
  const first = rows[0];
  if (!first) return null;
  const place = placeOf({ name: first.venture_name, slug: first.venture_slug });
  return (
    <Link href={`/ventures/${first.venture_slug}`} data-testid="venture-today" className={`tile tile-wide tile-due place-${place}`}>
      <PlaceArt place={place} lit />
      <span className="text-sm">{dueWords(first.due_on, today)}{rows.length > 1 ? `, and ${rows.length - 1} more` : ""}</span>
      <span>
        <span className="tile-small font-display">{first.label}</span>
        <span className="block truncate text-sm">{first.venture_name}</span>
      </span>
    </Link>
  );
}

/** A story as its publisher's picture. */
export function NewsTile({ story, shape }: { story: FeedStory; shape: string }) {
  return (
    <a href={story.url} target="_blank" rel="noopener noreferrer" data-testid="tile-news" className={`tile tile-photo ${shape} hue-${story.id % 7}`}>
      <Picture id={story.id} wide />
      <span className="photo-words">
        <span className="photo-line">{story.sourceName}</span>
        <span className="photo-title font-display">{story.title}</span>
      </span>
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
