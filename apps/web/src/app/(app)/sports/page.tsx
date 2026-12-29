import type { Metadata } from "next";

import { headers } from "next/headers";

import { FaceRow } from "@/components/feed/face-row";
import { WallSection } from "@/components/feed/wall-section";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { forYouStories, latestStories, sportsFaces } from "@/lib/feed/data";
import { whoFromParam } from "@/lib/feed/faces";
import { SPORT_CHIPS, feedHref, pageFromParam, sportFromParam, tabFromParam } from "@/lib/feed/types";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Sports News" };

// Sports News (Chat 3 Phase 3; docs/sports_news.md): the sports pillar on the
// same engine as Home. Chips filter by stories.sport (All shows stories with
// no sport too); a face shows one person or team. All kept in the URL. Reactions here write
// pillar 'sports' and train only the sports profile.

type SportsParams = {
  sport?: string | string[];
  feed?: string | string[];
  who?: string | string[];
  latest?: string | string[];
  foryou?: string | string[];
};

export default async function SportsPage({ searchParams }: { searchParams: Promise<SportsParams> }) {
  await requireOwner();
  const supabase = await createClient();
  const params = await searchParams;
  const sport = sportFromParam(params.sport);
  // One person's stories are newest first: the learned order can't be asked for one name.
  const tab = params.who ? "latest" : tabFromParam(params.feed);
  const page = pageFromParam(tab === "latest" ? params.latest : params.foryou);
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  // Display only ("3 hr ago", the counts): rendered per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const faces = await sportsFaces(supabase, now);
  const who = whoFromParam(params.who, faces);
  const feed = who
    ? await latestStories(supabase, { pillar: "sports", page, withTests, words: who.words })
    : tab === "latest"
      ? await latestStories(supabase, { pillar: "sports", page, withTests, sport })
      : await forYouStories(supabase, { pillar: "sports", page, sport });

  return (
    <WallSection
      name="Sports"
      pillar="sports"
      tab={tab}
      tabHref={(t) => feedHref("/sports", { tab: t, sport, anchor: false })}
      chips={SPORT_CHIPS.map((c) => ({
        key: c.sport ?? "all", label: c.label, on: !who && c.sport === sport,
        href: feedHref("/sports", { tab: who ? "for-you" : tab, sport: c.sport, anchor: false }),
      }))}
      chipTestId="sport-chip"
      chipsLabel="Sport"
      stories={feed.stories}
      page={page}
      pageHref={(p) => feedHref("/sports", { tab, sport: who ? null : sport, who: who?.id, page: p, anchor: false })}
      hasMore={feed.hasMore}
      now={now}
      empty={who ? `Nothing on ${who.short} yet.` : sport ? "Nothing here yet. Everything has the rest." : "No stories yet. They come in every half hour."}
    >
      <FaceRow faces={faces} on={who?.id ?? null} />
    </WallSection>
  );
}
