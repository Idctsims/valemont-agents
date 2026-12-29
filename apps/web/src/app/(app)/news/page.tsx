import type { Metadata } from "next";

import { headers } from "next/headers";

import { WallSection } from "@/components/feed/wall-section";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { forYouStories, latestStories } from "@/lib/feed/data";
import { NEWS_CHIPS, categoryFromParam, feedHref, pageFromParam, tabFromParam } from "@/lib/feed/types";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "News" };

// News (Chat 3 Phase 3 scope addition, owner 2026-10-12): Home's whole feed,
// pillar home, with For you / Latest and the category chips
// (stories.category, db/042), all kept in the URL. Home's pillar ONLY: For
// you passes p_cross_cap 0, so no tier-1 sports story crosses in (db/043);
// Latest reads pillar home. Reactions here are Home
// reactions (pillar home) and train Home's profile. Sports has its own page.

type NewsParams = {
  category?: string | string[];
  feed?: string | string[];
  latest?: string | string[];
  foryou?: string | string[];
};

export default async function NewsPage({ searchParams }: { searchParams: Promise<NewsParams> }) {
  await requireOwner();
  const supabase = await createClient();
  const params = await searchParams;
  const category = categoryFromParam(params.category);
  const tab = tabFromParam(params.feed);
  const page = pageFromParam(tab === "latest" ? params.latest : params.foryou);
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const feed =
    tab === "latest"
      ? await latestStories(supabase, { pillar: "home", page, withTests, category })
      : // Home's pillar only: no tier-1 sports cross-ins on /news (owner, 2026-10-13).
        await forYouStories(supabase, { pillar: "home", page, category, crossCap: 0 });
  // Display only ("3h"): rendered per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  return (
    <WallSection
      name="News"
      pillar="home"
      tab={tab}
      tabHref={(t) => feedHref("/news", { tab: t, category, anchor: false })}
      chips={NEWS_CHIPS.map((c) => ({
        key: c.category ?? "all", label: c.label, on: c.category === category,
        href: feedHref("/news", { tab, category: c.category, anchor: false }),
      }))}
      chipTestId="category-chip"
      chipsLabel="Category"
      stories={feed.stories}
      page={page}
      pageHref={(p) => feedHref("/news", { tab, category, page: p, anchor: false })}
      hasMore={feed.hasMore}
      now={now}
      empty={category ? "Nothing here yet. Everything has the rest." : "No stories yet. They come in every half hour."}
    />
  );
}
