import { expect, test } from "@playwright/test";

import { contrastWithWhite } from "./support/contrast";
import type { FeedStory } from "../src/lib/feed/types";
import { toneOf } from "../src/lib/pictures/tone";
import { likeHref, parseLike } from "../src/lib/screening/like";
import { groupTrailers, trailerCard } from "../src/lib/screening/trailers";
import { runLength } from "../src/lib/screening/types";
import { castOf } from "../src/lib/tmdb/credits";
import { serviceUrl } from "../src/lib/tmdb/services";

// The big screen's pure parts (owner, Dec 29). No network.

test.describe("the page's colour", () => {
  const flat = (r: number, g: number, b: number) => Array.from({ length: 30 }, () => [r, g, b]).flat();
  test("white words stay readable on it, whatever the picture", () => {
    const pictures: [number, number, number][] = [[255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [255, 255, 255], [0, 0, 0], [120, 90, 60]];
    for (const p of pictures) {
      const t = toneOf(flat(...p));
      expect(t.page).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrastWithWhite(t.page), String(p)).toBeGreaterThan(9);
      expect(contrastWithWhite(t.panel), String(p)).toBeGreaterThan(7);
    }
  });
  test("it keeps the picture's hue", () => {
    const { page } = toneOf(flat(20, 60, 200));
    const [r, , b] = [1, 3, 5].map((i) => parseInt(page.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(r);
  });
});

test("cast: films and series, the first part, no picture path that isn't one", () => {
  expect(castOf("movie", { credits: { cast: [{ id: 1, name: "Matt Damon", character: "Mike McDermott", profile_path: "/a.jpg" }, { id: 2, name: "", character: "x" }] } }))
    .toEqual([{ id: 1, name: "Matt Damon", role: "Mike McDermott", photo: "/a.jpg" }]);
  expect(castOf("tv", { aggregate_credits: { cast: [{ id: 3, name: "Don Cheadle", roles: [{ character: "Marty Kaan / Self (voice)" }], profile_path: "http://x" }] } }))
    .toEqual([{ id: 3, name: "Don Cheadle", role: "Marty Kaan", photo: null }]);
  expect(castOf("tv", {})).toEqual([]);
});

test("trailers: the title, what the clip is, the video", () => {
  const s = (title: string, trailer?: FeedStory["trailer"], url = "https://www.youtube.com/watch?v=OCYt_o0BYRE") => trailerCard({ id: 1, title, url, trailer } as FeedStory);
  expect(s("The Beekeeper 2 | The fight of the century.")).toEqual({ id: 1, name: "The Beekeeper 2", line: "The fight of the century.", url: "https://www.youtube.com/watch?v=OCYt_o0BYRE", videoKey: "OCYt_o0BYRE" });
  expect(s("When Harry Met Sally... | Official Trailer", { status: "matched", kind: "movie", tmdbId: 639, name: "When Harry Met Sally..." }).line).toBe("Official Trailer");
  expect(s("Dune", null, "https://example.com/x")).toMatchObject({ name: "Dune", line: "Trailer", videoKey: null });
});

test("more like this survives its address; length and service links read right", () => {
  const u = new URL(likeHref("movie", 98, "Gladiator & Sons", "2000"), "https://x.test");
  expect(parseLike(u.searchParams.get("like")!, u.searchParams.get("label")!, u.searchParams.get("year")!)).toEqual({ kind: "movie", id: 98, label: "Gladiator & Sons", year: 2000 });
  expect(parseLike("person:1", "x", undefined)).toBeNull();
  expect([runLength(135), runLength(120), runLength(48)]).toEqual(["2h 15m", "2h", "48m"]);
  expect(serviceUrl("Netflix", "Love & Basketball")).toBe("https://www.netflix.com/search?q=Love%20%26%20Basketball");
});

test("trailers: one card a movie, its trailer first, its other clips behind it", () => {
  const m = { status: "matched", kind: "movie", tmdbId: 9, name: "Dune: Part Three" } as const;
  const s = (id: number, title: string, trailer?: FeedStory["trailer"]) => ({ id, title, url: "https://youtu.be/x", trailer }) as FeedStory;
  const g = groupTrailers([
    s(1, "Dune: Part Three | The future is now.", m), s(2, "Clerks II (2006) Official Trailer - Kevin Smith Movie"),
    s(3, "Dune: Part Three | Official Trailer", m), s(4, "Clerks II (2006) Final Trailer"),
  ]);
  expect(g.map((x) => [x.lead.id, x.more.map((c) => c.id), x.title?.tmdbId ?? null])).toEqual([[3, [1], 9], [2, [4], null]]);
  expect(g[1].lead).toMatchObject({ name: "Clerks II (2006)", line: "Official Trailer" });
});
