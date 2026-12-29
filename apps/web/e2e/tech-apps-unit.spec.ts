import { expect, test } from "@playwright/test";

import { appFromParam, appOf, countApps, hasPhoto, isOwnerName, newStars, offersCredits, shelf, shelfApps, techFrom, techLine, techTitle, techWhy } from "../src/lib/feed/apps";
import type { FeedStory, RepoInfo } from "../src/lib/feed/types";

const NOW = Date.parse("2026-12-29T22:00:00Z");
const story = (o: Partial<FeedStory>): FeedStory => ({
  id: 1, title: "A story", summary: "It happened.", sourceName: "Vercel", url: "https://vercel.com/blog/a", publishedAt: "2026-12-28T12:00:00Z",
  itemCount: 1, outlets: [], isTest: false, whyItMatters: null, loved: false, official: true, publishedPrecision: "time", ...o,
});
const repo = (o: Partial<RepoInfo> = {}): RepoInfo => ({ fullName: "NVIDIA/NOCA", stars: 14239, stars7d: 7304, stars7dSource: "trending_weekly", language: "Python", topics: [], surge: false, ...o });

test("sources group into the apps the owner knows", () => {
  expect(appOf("Claude Code releases")?.key).toBe("claude");
  expect(appOf("Show HN")?.key).toBe("hn");
  expect(appOf("Next.js")?.key).toBe("vercel");
  expect(appOf("Variety")).toBeNull();
  expect(appFromParam(["openai", "x"])?.name).toBe("OpenAI");
  expect(appFromParam("deals")).toBeNull();
  expect(countApps(["Vercel", "Hacker News", "Show HN", "Variety"])).toEqual({ vercel: 1, hn: 2 });
  expect(shelfApps({}, null)).toHaveLength(6);
  expect(shelfApps({ cursor: 1 }, null)).toHaveLength(7);
  expect(shelfApps({}, "cursor")).toHaveLength(7);
});

test("plain titles", () => {
  expect(techTitle(story({ title: "v2.1.357", sourceName: "Claude Code releases" }))).toBe("Claude Code 2.1.357");
  expect(techTitle(story({ title: "Show HN: Kanti TTS" }))).toBe("Kanti TTS");
  expect(techTitle(story({ title: "Nitro v3 on Vercel" }))).toBe("Nitro v3 on Vercel");
  expect(techTitle(story({ title: "NVIDIA/NOCA", repo: repo() }))).toBe("NOCA");
  expect(techFrom(story({ repo: repo(), sourceName: "GitHub" }))).toBe("NVIDIA on GitHub");
  expect(techFrom(story({ sourceName: "OpenAI Developer Community" }))).toBe("OpenAI");
});

test("an estimate of new stars is never said as a count", () => {
  expect(newStars(repo({ stars7d: 12, stars7dSource: "measured" }))).toEqual({ count: "+12", label: "stars this week" });
  for (const s of ["trending_weekly", "trending_daily", "age_average"] as const) expect(newStars(repo({ stars7dSource: s }))!.count).toMatch(/^about /);
  expect(newStars(repo({ stars7dSource: "since_created" }))!.label).toBe("stars since it started");
  expect(newStars(repo({ stars7d: null }))).toBeNull();
  expect(techLine(story({ repo: repo() }), NOW)).toBe("about 7,304 new stars this week");
  expect(techLine(story({}), NOW)).toBe("Vercel, yesterday");
});

test("reasons, photos, credits and account names", () => {
  expect(techWhy(story({ whyItMatters: "General interest." }))).toBeNull();
  expect(techWhy(story({ whyItMatters: "You run it on Windows." }))).toBe("You run it on Windows.");
  expect(hasPhoto("https://github.com/a/b")).toBe(false);
  expect(hasPhoto("https://www.theverge.com/x")).toBe(true);
  expect(offersCredits(story({ title: "Build in 3D and compete for $8.5k in OpenAI API credits" }))).toBe(true);
  expect(offersCredits(story({ title: "Compete for $8.5k in credits", official: false }))).toBe(false);
  expect(offersCredits(story({ title: "Usage credits now roll over", summary: null }))).toBe(false);
  expect(isOwnerName("anthropics")).toBe(true);
  for (const bad of ["../x", "", "a/b", "a.b", "-x"]) expect(isOwnerName(bad)).toBe(false);
});

test("the front shows each story once", () => {
  const prize = story({ id: 9, title: "Win $5k in credits" });
  const s = shelf(
    [story({ id: 2, official: false, sourceName: "Hacker News" }), story({ id: 1 }), story({ id: 3, repo: repo(), official: false }), story({ id: 4, repo: repo(), official: false, whyItMatters: "Use it." })],
    [prize, story({ id: 1 }), story({ id: 5 }), story({ id: 6, publishedAt: "2026-11-01T00:00:00Z" })],
    NOW,
  );
  expect([s.hero?.id, s.prize?.id]).toEqual([1, 9]);
  expect(s.landed.map((x) => x.id)).toEqual([5]);
  expect(s.tries.map((x) => x.id)).toEqual([4, 3]);
  expect(s.talk.map((x) => x.id)).toEqual([2]);
  expect(shelf([], [], NOW)).toEqual({ hero: null, prize: null, landed: [], tries: [], talk: [] });
});
