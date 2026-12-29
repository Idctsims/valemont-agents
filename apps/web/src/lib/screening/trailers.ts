import { youtubeStill } from "@/lib/pictures/find";
import type { FeedStory } from "@/lib/feed/types";

/** A trailer story as a card: the title's name, what the clip is, and its YouTube video. */
export function trailerCard(s: FeedStory): { id: number; name: string; line: string; url: string; videoKey: string | null } {
  const parts = s.title.split(/\s+[|–—]\s+|\s+-\s+/).map((x) => x.trim()).filter(Boolean);
  const name = s.trailer?.status === "matched" ? s.trailer.name : (parts[0] ?? s.title);
  const line = parts.find((x) => /trailer|teaser|clip|first look|featurette|sneak/i.test(x) && x !== name) ?? parts.find((x) => x !== name && x !== parts[0]) ?? "Trailer";
  return { id: s.id, name, line, url: s.url, videoKey: /\/vi\/([\w-]{11})\//.exec(youtubeStill(s.url) ?? "")?.[1] ?? null };
}
