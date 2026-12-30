import { youtubeStill } from "@/lib/pictures/find";
import type { FeedStory } from "@/lib/feed/types";

export type TrailerCard = { id: number; name: string; line: string; url: string; videoKey: string | null };

/** A trailer story as a card: the title's name, what the clip is, and its YouTube video. */
export function trailerCard(s: FeedStory): TrailerCard {
  const parts = s.title.split(/\s+[|–—]\s+|\s+-\s+/).map((x) => x.trim()).filter(Boolean);
  // "Clerks II (2006) Official Trailer" is a name and what the clip is, with nothing between.
  const [, bare, kind] = /^(.{3,}?)\s+((?:official|final|new|first)?\s*(?:movie\s+)?(?:trailer|teaser)\b.*)$/i.exec(parts[0] ?? "") ?? [];
  const name = s.trailer?.status === "matched" ? s.trailer.name : (bare ?? parts[0] ?? s.title);
  const line = kind ?? parts.find((x) => /trailer|teaser|clip|first look|featurette|sneak/i.test(x) && x !== name) ?? parts.find((x) => x !== name && x !== parts[0]) ?? "Trailer";
  return { id: s.id, name, line, url: s.url, videoKey: /\/vi\/([\w-]{11})\//.exec(youtubeStill(s.url) ?? "")?.[1] ?? null };
}

/** One movie or show and its videos: the trailer first, the other clips behind it. */
export type TrailerGroup = {
  key: string;
  lead: TrailerCard;
  story: FeedStory;
  more: TrailerCard[];
  /** The TMDB title it was matched to. */
  title: { kind: "movie" | "tv"; tmdbId: number } | null;
};

/** The same movie or show, however its clips are worded. */
export function titleKey(s: FeedStory): string {
  return s.trailer?.status === "matched" ? `${s.trailer.kind}:${s.trailer.tmdbId}` : `name:${trailerCard(s).name.toLowerCase()}`;
}

/** Stories in order, one group a title, where the title first shows up. */
export function groupTrailers(stories: FeedStory[]): TrailerGroup[] {
  const by = new Map<string, FeedStory[]>();
  for (const s of stories) by.set(titleKey(s), [...(by.get(titleKey(s)) ?? []), s]);
  return [...by].map(([key, list]) => {
    const story = list.find((s) => /trailer/i.test(s.title)) ?? list.find((s) => /teaser/i.test(s.title)) ?? list[0];
    const t = story.trailer;
    return {
      key, story, lead: trailerCard(story), more: list.filter((s) => s !== story).map(trailerCard),
      title: t?.status === "matched" ? { kind: t.kind, tmdbId: t.tmdbId } : null,
    };
  });
}
