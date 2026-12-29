import type { SupabaseClient } from "@supabase/supabase-js";
import { Suspense } from "react";

import { todayDrop } from "@/lib/arsenal/data";
import { livePage } from "@/lib/betting/live-bets";
import { addUp, grow, secs } from "@/lib/betting/live-graph";
import { loadMyBets, loadNight, loadTonight } from "@/lib/betting/my-bets-data";
import type { Brief } from "@/lib/brief/types";
import { forYouStories } from "@/lib/feed/data";
import { HOME_SHORT_CROSS } from "@/lib/feed/types";
import { weekTally, type Goal } from "@/lib/goals/types";
import type { Part } from "@/lib/home/day";
import type { TodayRow } from "@/lib/ventures/types";

import { GameTile } from "./game-tile";
import type { Tonight } from "./sky";
import { BetsTile, DueTile, GoalsTile, MoveTile, NewsTile, ParlaysTile, PosterTile, WordTile } from "./tiles";

// The wall rearranges for the hour (the approved mock): your move leads the
// day, your bets lead the night. The slow reads (the feed, the bets) arrive on
// their own, so none of them holds the page.

type Props = {
  supabase: SupabaseClient;
  part: Part;
  day: string;
  today: string;
  brief: Brief | null;
  goals: Goal[];
  due: TodayRow[];
  tonight: Tonight | null;
  withTests: boolean;
};

export function Wall({ supabase, part, day, today, brief, goals, due, tonight, withTests }: Props) {
  const tally = weekTally(goals);
  const move = brief?.body.one_move;
  const night = part === "night";
  const feed = forYouStories(supabase, { pillar: "home", page: 1, crossCap: HOME_SHORT_CROSS });
  // Read by up to three tiles; a failure is each tile's to show as nothing.
  feed.catch(() => undefined);

  const word = <Quiet key="word"><Word supabase={supabase} withTests={withTests} /></Quiet>;
  const bets = <Quiet key="bets"><Bets supabase={supabase} withTests={withTests} /></Quiet>;
  const game = <GameTile key="game" day={day} nth={night ? 1 : 0} />;
  const moveTile = move ? <MoveTile key="move" text={move} big={!night} /> : null;
  const poster = tonight && <PosterTile key="title" href={tonight.href} poster={tonight.poster} name={tonight.name} line={tonight.line} />;
  const small = [
    <GoalsTile key="goals" done={tally.done} held={tally.held} />,
    <DueTile key="due" rows={due} today={today} />,
    <ParlaysTile key="parlays" at={part === "morning" ? "10:45" : "4:45"} />,
  ];
  const news = (n: number, full = false) => <Quiet key={`news${n}`}><News feed={feed} n={n} full={full} /></Quiet>;

  const order = {
    morning: [moveTile, word, poster, ...small, news(0), bets, news(1), news(2, true)],
    afternoon: [moveTile, game, poster, ...small, word, bets, news(0), news(1, true)],
    night: [bets, game, poster, moveTile, small[0], word, news(0), small[1], news(1, true)],
  }[part];

  return <div data-testid="home-wall" data-part={part} className="wall">{order}</div>;
}

const Quiet = ({ children }: { children: React.ReactNode }) => <Suspense fallback={null}>{children}</Suspense>;

/** A tile that can't be read is left out, and logged: one bad read never takes Home down. */
async function orNothing<T>(what: string, read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (e) {
    console.error(`home ${what}: ${(e as Error).message}`);
    return null;
  }
}

async function News({ feed, n, full }: { feed: ReturnType<typeof forYouStories>; n: number; full: boolean }) {
  const story = (await orNothing("news", feed))?.stories[n];
  return story ? <NewsTile story={story} full={full} /> : null;
}

async function Word({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  const drop = await orNothing("word", todayDrop(supabase, { withTests }));
  return drop?.word ? <WordTile word={drop.word} /> : null;
}

async function Bets({ supabase, withTests }: { supabase: SupabaseClient; withTests: boolean }) {
  const read = await orNothing("bets", Promise.all([loadMyBets(supabase, withTests, "all", 1), loadNight(supabase, withTests), loadTonight(supabase, withTests)]));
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
