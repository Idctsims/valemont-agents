import { expect, test } from "@playwright/test";

import { builtGroups } from "../src/lib/nav";
import { facesOf, spellings, whoFromParam } from "../src/lib/feed/faces";
import { SPORT_CHIPS, feedHref, sportFromParam } from "../src/lib/feed/types";

// Sports News' pure helpers (Chat 3 Phase 3): the chips, their URL state, and
// that Home's feed URLs are exactly Phase 2's. No page, no server.

test.describe("sport chips", () => {
  test("Everything, then the five, in that order", () => {
    expect(SPORT_CHIPS.map((c) => c.label)).toEqual(["Everything", "College football", "NFL", "NBA", "F1", "Golf"]);
    expect(SPORT_CHIPS.map((c) => c.sport)).toEqual([null, "cfb", "nfl", "nba", "f1", "golf"]);
  });

  test("?sport= is a chip; anything else is All", () => {
    expect(sportFromParam("golf")).toBe("golf");
    expect(sportFromParam(["f1", "nba"])).toBe("f1");
    for (const raw of [undefined, "", "GOLF", "mlb", "none", ["x"]]) expect(sportFromParam(raw)).toBeNull();
  });
});

test.describe("faces", () => {
  const follows = [{ id: 1, name: "Alabama Crimson Tide", aliases: ["alabama", "alabama football"] }, { id: 4, name: "Lewis Hamilton", aliases: ["hamilton"] }, { id: 9, name: "New Person", aliases: null }];
  const recent = [{ entities: ["Alabama", "SEC"] }, { entities: ["Alabama football"] }, { entities: ["Kyle Hamilton"] }, { entities: null }];

  test("counts whole names only, and knows its pictures", () => {
    const f = facesOf(follows, recent);
    expect(f.map((x) => [x.short, x.count, !!x.img])).toEqual([["Alabama", 2, true], ["Hamilton", 0, true], ["Person", 0, false]]);
    expect(spellings("A", ["b, c", "d-e f"])).toEqual(["A", "D-E F", "D-e f"]);
  });

  test("?who= is one of the faces, and stays through pages", () => {
    const f = facesOf(follows, []);
    expect(whoFromParam("4", f)?.name).toBe("Lewis Hamilton");
    for (const raw of [undefined, "", "99", "x"]) expect(whoFromParam(raw, f)).toBeNull();
    expect(feedHref("/sports", { tab: "latest", who: 4, page: 2, anchor: false })).toBe("/sports?who=4&feed=latest&latest=2");
  });
});

test.describe("feed URLs", () => {
  test("Home's are Phase 2's, unchanged", () => {
    expect(feedHref("/", { tab: "for-you" })).toBe("/#stories");
    expect(feedHref("/", { tab: "latest" })).toBe("/?feed=latest#stories");
    expect(feedHref("/", { tab: "latest", page: 2 })).toBe("/?feed=latest&latest=2#stories");
    expect(feedHref("/", { tab: "for-you", page: 3 })).toBe("/?foryou=3#stories");
  });

  test("Sports keeps the chip through tabs and pages", () => {
    expect(feedHref("/sports", { tab: "for-you", sport: "golf" })).toBe("/sports?sport=golf#stories");
    expect(feedHref("/sports", { tab: "latest", sport: "golf", page: 2 })).toBe("/sports?sport=golf&feed=latest&latest=2#stories");
    expect(feedHref("/sports", { tab: "latest", sport: null, anchor: false })).toBe("/sports?feed=latest");
    expect(feedHref("/sports", { tab: "for-you", sport: null, anchor: false })).toBe("/sports");
  });
});

test.describe("navigation", () => {
  test("Sports News is built, at /sports (Game Day beside it, Chat 7 Phase 3; Betting, Chat 8 Phase 1)", () => {
    const sports = builtGroups().find((g) => g.key === "sports");
    expect(sports?.pages.map((p) => [p.label, p.href])).toEqual([
      ["Sports News", "/sports"], ["Game Day", "/gameday"], ["Betting", "/betting"],
    ]);
  });
});
