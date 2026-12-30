import type { SupabaseClient } from "@supabase/supabase-js";
import { Suspense } from "react";

import { todayDrop } from "@/lib/arsenal/data";
import { livePage } from "@/lib/betting/live-bets";
import { addUp, grow, secs } from "@/lib/betting/live-graph";
import { loadMyBets, loadNight, loadTonight } from "@/lib/betting/my-bets-data";
import { homeTicket } from "@/lib/betting/home-ticket";
import type { Brief } from "@/lib/brief/types";
import { forYouStories } from "@/lib/feed/data";
import { HOME_SHORT_CROSS } from "@/lib/feed/types";
import type { Goal } from "@/lib/goals/types";
import type { Part } from "@/lib/home/day";
import { held } from "@/lib/home/held";
import { lastSeen } from "@/lib/home/last";
import { newTrailers } from "@/lib/screening/trailers-data";
import type { TodayRow } from "@/lib/ventures/types";

import { GameTile } from "./game-tile";
import { ParlayTile } from "./parlay-tile";
import type { Tonight } from "./sky";
import { BetsTile, DueTile, GoalsTile, MoveTile, NewsTile, PosterTile, WordTile } from "./tiles";
import { TrailersTile } from "./trailers-tile";

// The wall rearranges for the hour (the approved mock): your move leads the
// day, your bets lead the night. Every card arrives on its own, into a space
// already its shape, so none of them holds the page. The slow ones (news, the
// film, the parlay, the trailers) stand there as they were last time until
// the new one lands.

export type Reads = {
  goals: Promise<Goal[] | null>;
  due: Promise<TodayRow[] | null>;
  brief: Promise<Brief | null>;
  tonight: Promise<Tonight | null>;
};
type Props = { supabase: SupabaseClient; part: Part; day: string; today: string; reads: Reads; withTests: boolean };

export function Wall({ supabase, part, day, today, reads, withTests }: Props) {
  const night = part === "night";
  // Rendered per request: what is on is as of now.
  // eslint-disable-next-line react-hooks/purity
  const now = Math.floor(Date.now() / 1000);
  // Only what the tiles draw is kept for next time.
  const keep = <T,>(card: string, read: Promise<T | null>): Kept<T> => ({ read, last: withTests ? Promise.resolve(null) : lastSeen(card, read) });
  const feed = keep("news", held("news", forYouStories(supabase, { pillar: "home", page: 1, crossCap: HOME_SHORT_CROSS }).then((f) => f.stories.slice(0, 3))));
  const film = keep("film", reads.tonight);
  const ticket = keep("parlay", held("parlay", homeTicket(supabase, now, withTests)));
  const reel = keep("trailers", held("trailers", newTrailers(supabase, { withTests, limit: 6 }).then((g) => g.map((x) => x.lead))));

  const move = <Slot key="move" shape={night ? "" : "tile-wide"}><Move read={reads.brief} big={!night} /></Slot>;
  const goals = <Slot key="goals" shape="tile-wide"><Goals read={reads.goals} /></Slot>;
  const due = <Suspense key="due" fallback={null}><Due read={reads.due} today={today} /></Suspense>;
  const title = <Card key="title" shape="tile-tall" from={film} draw={(t) => <PosterTile {...t} />} />;
  const word = <Slot key="word" shape="tile-wide"><Word supabase={supabase} withTests={withTests} /></Slot>;
  const parlay = <Card key="parlay" shape="tile-wide" from={ticket} draw={(found) => <ParlayTile found={found} now={now} />} none={<ParlayTile found={null} now={now} />} />;
  const trailers = <Card key="trailers" shape="tile-wide tile-tall" from={reel} draw={(t) => (t.length ? <TrailersTile trailers={t} /> : null)} />;
  const bets = <Suspense key="bets" fallback={night ? <i aria-hidden className="tile tile-wait tile-wide tile-tall" /> : null}><Bets supabase={supabase} withTests={withTests} /></Suspense>;
  const game = <GameTile key="game" day={day} nth={night ? 1 : 0} />;
  const news = (n: number, shape: string) => <Card key={`news${n}`} shape={shape} from={feed} draw={(f) => (f[n] ? <NewsTile story={f[n]} shape={shape} /> : null)} />;

  const order = {
    morning: [move, title, news(0, "tile-tall"), word, goals, due, trailers, parlay, bets, news(1, "tile-wide"), news(2, "tile-wide")],
    afternoon: [move, game, title, news(0, "tile-tall"), goals, parlay, due, trailers, word, bets, news(1, "tile-wide"), news(2, "tile-wide")],
    night: [bets, game, title, news(0, "tile-tall"), trailers, parlay, goals, word, move, due, news(1, "tile-wide"), news(2, "tile-wide")],
  }[part];

  return <div data-testid="home-wall" data-part={part} className="wall">{order}</div>;
}

/** A card's place while it is read. */
const Slot = ({ shape, children }: { shape: string; children: React.ReactNode }) => (
  <Suspense fallback={<i aria-hidden className={`tile tile-wait ${shape}`} />}>{children}</Suspense>
);

type Kept<T> = { read: Promise<T | null>; last: Promise<T | null> };
type Drawn<T> = { from: Kept<T>; draw: (v: T) => React.ReactNode; none?: React.ReactNode };

/** A slow card: last time's at once, then today's in its place. If today's
 * can't be read, last time's stays. */
function Card<T>({ shape, ...card }: Drawn<T> & { shape: string }) {
  return <Suspense fallback={<Slot shape={shape}><Before {...card} shape={shape} /></Slot>}><Now {...card} /></Suspense>;
}

async function Before<T>({ from, draw, shape }: Drawn<T> & { shape: string }) {
  const v = await from.last;
  return v === null ? <i aria-hidden className={`tile tile-wait ${shape}`} /> : draw(v);
}

async function Now<T>({ from, draw, none = null }: Drawn<T>) {
  const [now, last] = [await from.read, await from.last];
  const v = now ?? last;
  // It takes the old one's place: no second entrance.
  return v === null ? none : last === null ? draw(v) : <div className="tile-swap">{draw(v)}</div>;
}

async function Move({ read, big }: { read: Reads["brief"]; big: boolean }) {
  const text = (await read)?.body.one_move;
  return text ? <MoveTile text={text} big={big} /> : null;
}

async function Goals({ read }: { read: Reads["goals"] }) {
  const goals = await read;
  return goals && <GoalsTile goals={goals} />;
}

async function Due({ read, today }: { read: Reads["due"]; today: string }) {
  const rows = await read;
  return rows && <DueTile rows={rows} today={today} />;
}

async function Word({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  const drop = await held("word", todayDrop(supabase, { withTests }));
  return drop?.word ? <WordTile word={drop.word} /> : null;
}

async function Bets({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  const read = await held("bets", Promise.all([loadMyBets(supabase, withTests, "all", 1), loadNight(supabase, withTests), loadTonight(supabase, withTests)]));
  if (!read) return null;
  const [page, night, tonight] = read;
  if (!page.open.length || !night) return null;
  // Rendered per request: the worth is as of now.
  // eslint-disable-next-line react-hooks/purity
  const now = Math.floor(Date.now() / 1000);
  const lp = livePage(page.open, night, {}, now);
  if (!lp.bets.length || lp.unpriced === lp.bets.length) return null;
  const lines = grow(tonight?.tonight.lines ?? {}, night.bets);
  const mine = lp.bets.map((x) => ({ k: x.d.bet.k, put: x.d.bet.risk ?? x.d.bet.staked, opened: secs(x.d.bet.o) }));
  const points = addUp(mine, lines, tonight?.tonight.from ?? now);
  return <BetsTile worth={lp.worth} put={lp.staked} points={points.length ? [...points, { t: now, v: lp.worth }] : []} />;
}
