import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { hiddenIds, latestStories, storiesInOrder } from "@/lib/feed/data";
import { PAGE_SIZE, type FeedStory } from "@/lib/feed/types";
import { held } from "@/lib/home/held";

import { trailersForYouIds } from "./recs";
import { groupTrailers, type TrailerGroup } from "./trailers";

// Trailers, newest first unless asked otherwise. Not interested on a trailer
// is about the movie or show, so its other clips go with it.

/** The titles the owner passed on, as "kind:tmdbId". */
async function passedOn(supabase: SupabaseClient): Promise<Set<string>> {
  const hidden = await hiddenIds(supabase, "screening");
  if (!hidden.length) return new Set();
  const { data, error } = await supabase
    .from("title_trailers")
    .select("title:titles!inner(kind, tmdb_id), item:content_items!inner(story_id)")
    .in("item.story_id", hidden);
  if (error) throw new Error(`Couldn't read the trailers you passed on: ${error.message}`);
  return new Set(((data ?? []) as unknown as { title: { kind: string; tmdb_id: number } }[]).map((r) => `${r.title.kind}:${r.title.tmdb_id}`));
}

const keep = (stories: FeedStory[], gone: Set<string>) =>
  stories.filter((s) => s.trailer?.status !== "matched" || !gone.has(`${s.trailer.kind}:${s.trailer.tmdbId}`));

export async function trailerStories(
  supabase: SupabaseClient, opts: { order: "latest" | "for_you"; page: number; withTests: boolean },
): Promise<{ stories: FeedStory[]; hasMore: boolean }> {
  const { order, page, withTests } = opts;
  const [read, gone] = await Promise.all([
    order === "latest"
      ? latestStories(supabase, { pillar: "screening", page, withTests })
      : trailersForYouIds(supabase, page, PAGE_SIZE, { withTests }).then((ids) => storiesInOrder(supabase, { pillar: "screening", ids, withTests })),
    held("passed trailers", passedOn(supabase)),
  ]);
  return { stories: keep(read.stories, gone ?? new Set()), hasMore: read.hasMore };
}

/** The newest trailers, one a title. */
export async function newTrailers(supabase: SupabaseClient, opts: { withTests: boolean; limit: number }): Promise<TrailerGroup[]> {
  const { stories } = await trailerStories(supabase, { order: "latest", page: 1, withTests: opts.withTests });
  return groupTrailers(stories).slice(0, opts.limit);
}
