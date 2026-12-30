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
import { newTrailers } from "@/lib/screening/trailers-data";
import type { TodayRow } from "@/lib/ventures/types";

import { GameTile } from "./game-tile";
import { ParlayTile } from "./parlay-tile";
import type { Tonight } from "./sky";
import { BetsTile, DueTile, GoalsTile, MoveTile, NewsTile, PosterTile, WordTile } from "./tiles";
import { TrailersTile } from "./trailers-tile";

// The wall rearranges for the hour (the approved mock): your move leads the
// day, your bets lead the night. Every card arrives on its own, into a space
// already its shape, so none of them holds the page.

export type Reads = {
  goals: Promise<Goal[] | null>;
  due: Promise<TodayRow[] | null>;
  brief: Promise<Brief | null>;
  tonight: Promise<Tonight | null>;
};
type Props = { supabase: SupabaseClient; part: Part; day: string; today: string; reads: Reads; withTests: boolean };

export function Wall({ supabase, part, day, today, reads, withTests }: Props) {
  const night = part === "night";
  const feed = held("news", forYouStories(supabase, { pillar: "home", page: 1, crossCap: HOME_SHORT_CROSS }));

  const move = <Slot key="move" shape={night ? "" : "tile-wide"}><Move read={reads.brief} big={!night} /></Slot>;
  const goals = <Slot key="goals" shape="tile-wide"><Goals read={reads.goals} /></Slot>;
  const due = <Suspense key="due" fallback={null}><Due read={reads.due} today={today} /></Suspense>;
  const title = <Slot key="title" shape="tile-tall"><Title read={reads.tonight} /></Slot>;
  const word = <Slot key="word" shape="tile-wide"><Word supabase={supabase} withTests={withTests} /></Slot>;
  const parlay = <Slot key="parlay" shape="tile-wide"><Parlay supabase={supabase} withTests={withTests} /></Slot>;
  const trailers = <Slot key="trailers" shape="tile-wide tile-tall"><Trailers supabase={supabase} withTests={withTests} /></Slot>;
  const bets = <Suspense key="bets" fallback={night ? <i aria-hidden className="tile tile-wait tile-wide tile-tall" /> : null}><Bets supabase={supabase} withTests={withTests} /></Suspense>;
  const game = <GameTile key="game" day={day} nth={night ? 1 : 0} />;
  const news = (n: number, shape: string) => <Slot key={`news${n}`} shape={shape}><News feed={feed} n={n} shape={shape} /></Slot>;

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

async function Title({ read }: { read: Reads["tonight"] }) {
  const t = await read;
  return t && <PosterTile {...t} />;
}

async function News({ feed, n, shape }: { feed: Promise<Awaited<ReturnType<typeof forYouStories>> | null>; n: number; shape: string }) {
  const story = (await feed)?.stories[n];
  return story ? <NewsTile story={story} shape={shape} /> : null;
}

async function Word({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  const drop = await held("word", todayDrop(supabase, { withTests }));
  return drop?.word ? <WordTile word={drop.word} /> : null;
}

async function Parlay({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  // Rendered per request: what is on is as of now.
  // eslint-disable-next-line react-hooks/purity
  const now = Math.floor(Date.now() / 1000);
  return <ParlayTile found={await held("parlay", homeTicket(supabase, now, withTests))} now={now} />;
}

async function Trailers({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  const groups = await held("trailers", newTrailers(supabase, { withTests, limit: 6 }));
  return groups?.length ? <TrailersTile trailers={groups.map((g) => g.lead)} /> : null;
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
