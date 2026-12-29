import { expect, test } from "@playwright/test";

import { bigIds, clockWords, type SlateRow } from "../src/lib/gameday/slate";
import { faceUrl, parseStars, parseSummaryStars, starLine } from "../src/lib/gameday/stars";
import { parseSummary } from "../src/lib/gameday/summary";
import { posterColors, slateSides } from "../src/lib/gameday/teams";

// Game Day's posters, the pure parts: who stands for a team, the clock in
// words, the two colours, which games go wide.

const shot = (sport: string, id: string) => `https://a.espncdn.com/i/headshots/${sport}/players/full/${id}.png`;
const lead = (name: string, value: string, who: string, headshot?: string) =>
  ({ name, leaders: [{ displayValue: value, athlete: { displayName: who, headshot } }] });

test("a leader's line in plain words", () => {
  expect(starLine("passingLeader", "70/118, 812 YDS, 6 TD, 3 INT")).toBe("812 passing yards");
  expect(starLine("rushingYards", "258 CAR, 1219 YDS, 7 TD")).toBe("1,219 rushing yards");
  expect(starLine("pointsPerGame", "20.1")).toBe("20.1 points a game");
  expect(starLine("goals", "1")).toBe("1 goal");
  expect(starLine("rating", "15.3 PPG")).toBeNull();
});

test("the star is the best leader with a face; a kicked-off game without them is asked for", () => {
  const game = (id: string, state: string, a: unknown[], h: unknown[]) => ({
    id, status: { type: { state } }, competitions: [{ competitors: [{ homeAway: "home", leaders: h }, { homeAway: "away", leaders: a }] }],
  });
  const { stars, missing } = parseStars({ events: [
    game("1", "pre", [lead("rushingLeader", "10 CAR, 90 YDS", "Back", shot("nfl", "2")), lead("passingLeader", "1/2, 30 YDS", "Quarterback", shot("nfl", "1"))],
      [lead("passingLeader", "1/2, 30 YDS", "No Photo"), lead("receivingLeader", "3 REC, 44 YDS", "Receiver", shot("nfl", "3"))]),
    game("2", "in", [], []), game("3", "pre", [], []),
  ] });
  expect(stars["1"]).toEqual([{ n: "Quarterback", l: "30 passing yards", p: "nfl/1" }, { n: "Receiver", l: "44 receiving yards", p: "nfl/3" }]);
  expect(missing).toEqual(["2"]);
  expect(faceUrl("nfl/1")).toContain("/i/headshots/nfl/players/full/1.png");
  expect(parseStars(null)).toEqual({ stars: {}, missing: [] });
  // A headshot from anywhere else is not shown.
  expect(parseStars({ events: [game("4", "pre", [lead("goals", "3", "X", "https://example.com/i.png")], [])] }).stars).toEqual({});
});

test("a summary's stars go to the right side", () => {
  const raw = {
    header: { competitions: [{ competitors: [{ homeAway: "home", team: { id: "9" } }, { homeAway: "away", team: { id: "4" } }] }] },
    leaders: [{ team: { id: "9" }, leaders: [{ name: "passingYards", leaders: [{ displayValue: "1/2, 40 YDS", athlete: { displayName: "Home QB", headshot: { href: shot("nfl", "7") } } }] }] }],
  };
  expect(parseSummaryStars(raw)).toEqual([null, { n: "Home QB", l: "40 passing yards", p: "nfl/7" }]);
});

test("the clock in words", () => {
  const w = (detail: string) => clockWords({ detail, status: "live" });
  expect(w("3:25 - 1st")).toBe("3:25 left in the 1st");
  expect(w("10:09 - 2nd Quarter")).toBe("10:09 left in the 2nd");
  expect(w("1:00 - OT")).toBe("1:00 left in OT");
  expect(w("End of 3rd")).toBe("End of the 3rd");
  expect(w("Halftime")).toBe("Halftime");
  expect(w("67'")).toBe("67'");
});

test("two teams in one colour: the home side wears its second", () => {
  expect(posterColors({ color: "fe5c00" }, { color: "f56600", alt: "522d80" })).toEqual({ "--a": "#fe5c00", "--b": "#522d80" });
  expect(posterColors({ color: "ffffff", alt: "101010" }, { color: "0000aa" })).toEqual({ "--a": "#101010", "--b": "#0000aa" });
  expect(posterColors(undefined, undefined)).toEqual({});
  const t = slateSides({ id: 1, aloc: "A", an: null, al: null, ac: null, hloc: "B", hn: null, hl: null, hc: null, aa: "00FF00", ha: "bad" });
  expect(t).toEqual([{ loc: "A", alt: "00ff00" }, { loc: "B" }]);
});

test("at most a quarter of a day goes wide, big games first", () => {
  const row = (id: number, o: Partial<SlateRow> = {}): SlateRow => ({ id, league: "nfl", day: "2026-12-29", at: "2026-12-29T20:00:00Z", tier: 3, status: "scheduled", ...o });
  const rows = [row(1, { tier: 1 }), row(2, { tier: 1 }), row(3, { bama: true }), row(4), row(5), row(6), row(7), row(8)];
  expect([...bigIds(rows)]).toEqual([1, 2]);
  expect([...bigIds([row(4)])]).toEqual([]);
});

test("the favorite is a point spread before the game, never a price", () => {
  const raw = (details: string, state = "pre") => ({
    header: { competitions: [{ status: { type: { state } }, competitors: [{ id: "1", homeAway: "home", team: { abbreviation: "DEN" } }, { id: "2", homeAway: "away", team: { abbreviation: "MIN" } }] }] },
    pickcenter: [{ details }],
  });
  expect(parseSummary(raw("DEN -4.5"), "nfl")?.favorite).toEqual({ side: "home", by: "4.5" });
  expect(parseSummary(raw("MIN -155"), "nhl")?.favorite).toBeUndefined();
  expect(parseSummary(raw("DEN -4.5", "in"), "nfl")?.favorite).toBeUndefined();
});
