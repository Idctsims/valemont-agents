import type { Metadata } from "next";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { LiveSlate } from "@/components/home/live-slate";
import { Sky, type Tonight } from "@/components/home/sky";
import { Wall } from "@/components/home/wall";
import { requireOwner } from "@/lib/auth";
import { briefFor } from "@/lib/brief/data";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { feedHref, pageFromParam, tabFromParam } from "@/lib/feed/types";
import { loadSlate } from "@/lib/gameday/data";
import { gameDay } from "@/lib/gameday/slate";
import { ensureRollover, weekGoals } from "@/lib/goals/data";
import { localToday } from "@/lib/goals/period";
import { hourAt, partAt } from "@/lib/home/day";
import { held } from "@/lib/home/held";
import { forYou } from "@/lib/screening/recs";
import { createClient } from "@/lib/supabase/server";
import { tmdbImage } from "@/lib/tmdb/services";
import { ventureToday } from "@/lib/ventures/data";

export const metadata: Metadata = { title: "Home" };

type HomeParams = { feed?: string | string[]; latest?: string | string[]; foryou?: string | string[] };

// Home (the approved mock, owner, Dec 29): the sky, what is next, and a wall
// that rearranges for the hour. Only the games hold the page; every card
// arrives on its own.
export default async function Home({ searchParams }: { searchParams: Promise<HomeParams> }) {
  await requireOwner();
  const params = await searchParams;
  // Home's feed tabs moved to /news (Chat 3 Phase 3): an old Home feed URL
  // (?feed=latest, ?latest=N, ?foryou=N) lands on the same view there.
  if (params.feed !== undefined || params.latest !== undefined || params.foryou !== undefined) {
    const tab = tabFromParam(params.feed);
    redirect(feedHref("/news", { tab, page: pageFromParam(tab === "latest" ? params.latest : params.foryou), anchor: false }));
  }
  const supabase = await createClient();
  const today = localToday();
  // Rendered per request: the hour is the page.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const day = gameDay(new Date(now));
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  // Everything starts reading now and lands when it is ready: only the games
  // hold the page, and Home stands without any one of them.
  const reads = {
    goals: held("goals", ensureRollover(supabase).then(() => weekGoals(supabase, today))),
    due: held("due", ventureToday(supabase)),
    brief: held("brief", briefFor(supabase, today, { withTests })),
    tonight: held("tonight", forYou(supabase, { withTests, limit: 6 }).then(tonightOf)),
  };
  const slate = (await held("slate", loadSlate(supabase, { day, all: false, withTests }))) ?? [];
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
  const games = slate.filter((r) => r.day === day || r.status === "live" || r.status === "delayed");

  return (
    <LiveSlate rows={games} now={now}>
      <Suspense fallback={<Sky day={day} weekday={weekday} tonight={null} />}>
        <SkyTonight day={day} weekday={weekday} tonight={reads.tonight} />
      </Suspense>
      <Wall supabase={supabase} part={partAt(hourAt(now))} day={day} today={today} reads={reads} withTests={withTests} />
    </LiveSlate>
  );
}

async function SkyTonight({ tonight, ...sky }: { day: string; weekday: string; tonight: Promise<Tonight | null> }) {
  return <Sky {...sky} tonight={await tonight} />;
}

/** The best thing to watch tonight, with its poster. */
function tonightOf(recs: Awaited<ReturnType<typeof forYou>>): Tonight | null {
  const pick = recs.find((r) => r.tonight.length && r.posterPath) ?? recs.find((r) => r.posterPath);
  const poster = tmdbImage(pick?.posterPath, "w780");
  return pick && poster
    ? { name: pick.name, href: `/screening/title/${pick.kind}/${pick.tmdbId}`, poster, line: pick.tonight.length ? `Tonight on ${pick.tonight[0]}` : "For you tonight" }
    : null;
}
