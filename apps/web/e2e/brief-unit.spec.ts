// The Morning Brief's web helpers, no browser and no server: the label time
// in the owner's zone, the late flag, latest-row-wins per date in the
// history, and the Brief pillar for Wags. Run: pnpm test:unit

import { expect, test } from "@playwright/test";

import { briefDay, briefTime, isLate, latestPerDate, type Brief } from "../src/lib/brief/types";
import { daySteps, filmName, findGame, game, ticketTitle, tickets } from "../src/lib/brief/steps";
import { pageSlice, parsePageContext } from "../src/lib/wags/page-context";

const b = (id: number, date: string, createdAt = "2026-10-11T11:15:00Z"): Brief => ({
  id,
  date,
  createdAt,
  body: { headline: `h${id}`, sections: [], one_move: "m" },
  fallback: false,
  model: "claude-sonnet-5-5",
  wordCount: 120,
  isTest: false,
});

test("the label shows the owner's local time", () => {
  // 11:15 UTC on Oct 11 is 6:15 AM in Chicago (CDT).
  expect(briefTime("2026-10-11T11:15:00Z")).toBe("6:15 AM");
  expect(briefDay("2026-10-11")).toBe("Sun, Oct 11");
});

test("a brief written after 9:45 AM Chicago is late", () => {
  expect(isLate("2026-10-11T14:45:00Z")).toBe(false); // 9:45
  expect(isLate("2026-10-11T14:46:00Z")).toBe(true); // 9:46
  expect(isLate("2026-10-11T11:15:00Z")).toBe(false);
});

test("history keeps the latest row per date, newest date first", () => {
  const out = latestPerDate([b(1, "2026-10-11"), b(3, "2026-10-12"), b(2, "2026-10-11")]);
  expect(out.map((x) => [x.date, x.id])).toEqual([
    ["2026-10-12", 3],
    ["2026-10-11", 2],
  ]);
});

test("Ask Wags about this sends the brief's slice", () => {
  const ctx = parsePageContext({ route: "/brief", label: "Brief", pillar: "brief" });
  expect(ctx).toEqual({ route: "/brief", label: "Brief", pillar: "brief" });
  expect(pageSlice({ brief: { headline: "H", one_move: "M" } }, ctx!)).toEqual({ headline: "H", one_move: "M" });
});

test.describe("the brief as a day", () => {
  const settled = "Settled since yesterday's brief: Safer 3 hit, 2 missed (+$93.38 paper); Mid 4 missed (−$63.40 paper); Lotto cross-sport 1 missed (−$3.19 paper).";

  test("tickets keep each tier's own figure", () => {
    const t = tickets(settled);
    expect(t.map((x) => [x.tier, x.hit, x.missed, x.money])).toEqual([["Safer", 3, 2, "+$93.38"], ["Mid", 0, 4, "−$63.40"], ["Lotto, mixed sports", 0, 1, "−$3.19"]]);
    expect(ticketTitle(t)).toBe("Safer made money, the rest didn’t");
    expect(ticketTitle(t.slice(1))).toBe("Nobody made money");
  });

  test("games: ranks dropped, evening from 5 PM, anything else stays words", () => {
    expect(game("CFB: No. 18 Houston Cougars vs No. 17 Oregon Ducks, 8:00 PM on ESPN.")).toEqual({ league: "CFB", away: "Houston Cougars", home: "Oregon Ducks", time: "8:00", tv: "ESPN", evening: true, at: 1200 });
    expect(game("NFL: Miami Dolphins at Green Bay Packers, 12:00 PM on Fox.")?.evening).toBe(false);
    expect(game("Golf, Hero World Challenge: R2 today; Matt Fitzpatrick leads at -7 after R1.")).toBeNull();
    const row = { tm: [{ loc: "Oregon", nick: "Ducks" }, { loc: "Houston", nick: "Cougars" }] as [{ loc: string; nick: string }, { loc: string; nick: string }] };
    expect(findGame([row], { away: "Houston Cougars", home: "Oregon Ducks" })).toBe(row);
    expect(findGame([row], { away: "Houston Rockets", home: "Oregon Ducks" })).toBeNull();
  });

  test("the pick's name, colons and all", () => {
    expect(filmName("Pick: Dexter: Resurrection (on Paramount+), because you loved Power Book II: Ghost.")).toBe("Dexter: Resurrection");
    expect(filmName("Top pick tonight: Dexter: Resurrection on Paramount+, matched to your Power Book II: Ghost.")).toBe("Dexter: Resurrection");
    expect(filmName("Nothing new.")).toBeNull();
  });

  test("every section lands somewhere, in the day's order; unknown ones keep their words", () => {
    const section = (key: string, ...lines: string[]) => ({ key, title: key, lines });
    const steps = daySteps({ headline: "h", one_move: "Call Sail Beach Club.", sections: [
      section("goals", "Goals: 0 of 10 done this week, and none are set."), section("ventures", "Ventures · Sail Beach Club: call.", "Ventures · Clipd: post."),
      section("sports_brief", "NBA: Miami Heat at Dallas Mavericks, 7:00 PM on NBC.", "CFB: Duke Blue Devils vs No. 16 Arizona Wildcats, 4:00 PM on CW."),
      section("parlays_brief", settled), section("arsenal_brief", "Power Word: sangfroid. Strongest reference: Ulm, for the boardroom. Quiz ready: 10."),
      section("feed", "A story (Skift)."), section("screening_brief", "Pick: Up, because."), section("new_thing", "Hello.")] });
    expect(steps.map((s) => s.kind)).toEqual(["move", "money", "papers", "goals", "games", "word", "games", "film", "other"]);
    expect(steps[0]).toMatchObject({ also: ["Clipd: post."] });
    expect(steps[3]).toMatchObject({ done: 0, of: 0 });
    expect(steps[5]).toMatchObject({ word: "sangfroid", ref: "Ulm, for the boardroom", line: "Quiz ready: 10." });
    expect(daySteps({ headline: "h", one_move: "m", sections: [] }).map((s) => s.kind)).toEqual(["move"]);
  });
});
