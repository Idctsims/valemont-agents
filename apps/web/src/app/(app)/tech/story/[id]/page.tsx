import type { Metadata } from "next";

import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { TechStory } from "@/components/tech/tech-story";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { appOf } from "@/lib/feed/apps";
import { latestStories, techStory } from "@/lib/feed/data";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Tech story" };

// One tech story, and where a free-credits push lands (worker feed/tech.py:
// "/tech/story/<id>"): the summary (or the headline alone until it lands), the
// original link, and the reactions, which write pillar 'tech'. A story that is
// not a real, kept tech story is a 404 (a test one needs the e2e marker).

export default async function TechStoryPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const supabase = await createClient();
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const story = await techStory(supabase, id, withTests);
  if (!story) notFound();
  const app = appOf(story.sourceName);
  const more = app ? (await latestStories(supabase, { pillar: "tech", page: 1, sources: app.sources })).stories : [];
  // Display only ("3 hr ago"): rendered per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  return <TechStory story={story} more={more.filter((s) => s.id !== id).slice(0, 4)} now={now} />;
}
