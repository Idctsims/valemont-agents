import type { Metadata } from "next";

import { headers } from "next/headers";

import { TechShelf, type TechList } from "@/components/tech/tech-shelf";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { appFromParam, shelf } from "@/lib/feed/apps";
import { forYouStories, latestStories, techFresh } from "@/lib/feed/data";
import { TECH_CHIPS, feedHref, pageFromParam, tabFromParam, techCategoryFromParam } from "@/lib/feed/types";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Tech Hub" };

// Tech Hub (Chat 4 Phase 1; docs/tech_hub.md, db/045), as a shelf of apps:
//   /tech               the front: For you's order for repos and Hacker News,
//                       the companies' own news newest first
//   ?app=claude         one app's stories, newest first
//   ?feed=latest        everything, newest first
//   ?category=tooling   one of the worker's categories, newest first (old links)
// Tech's pillar ONLY, in both directions: no tech story reaches Home or
// /news, and no Home or Sports story reaches this page (feed_for_you and the
// database's pillar guard). Reactions write pillar 'tech' on the story's page.

type TechParams = {
  app?: string | string[];
  category?: string | string[];
  feed?: string | string[];
  latest?: string | string[];
};

export default async function TechPage({ searchParams }: { searchParams: Promise<TechParams> }) {
  await requireOwner();
  const supabase = await createClient();
  const params = await searchParams;
  const app = appFromParam(params.app);
  const category = techCategoryFromParam(params.category);
  // Display only ("3 hr ago"): rendered per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const page = pageFromParam(params.latest);

  if (!app && !category && tabFromParam(params.feed) === "for-you") {
    const [fresh, ranked, official] = await Promise.all([
      techFresh(supabase, now),
      forYouStories(supabase, { pillar: "tech", page: 1 }),
      latestStories(supabase, { pillar: "tech", page: 1, official: true }),
    ]);
    return <TechShelf open={null} fresh={fresh} now={now} front={shelf(ranked.stories, official.stories, now)} />;
  }

  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const [fresh, feed] = await Promise.all([
    techFresh(supabase, now),
    latestStories(supabase, app ? { pillar: "tech", page, sources: app.sources } : { pillar: "tech", page, withTests, category }),
  ]);
  const list: TechList = {
    ...feed, page,
    title: app ? null : category ? TECH_CHIPS.find((c) => c.category === category)!.label : "Everything, newest first",
    pageHref: (p) => (app ? `/tech?app=${app.key}${p > 1 ? `&latest=${p}` : ""}` : feedHref("/tech", { tab: "latest", page: p, category, anchor: false })),
  };
  return <TechShelf open={app?.key ?? null} fresh={fresh} now={now} list={list} />;
}
