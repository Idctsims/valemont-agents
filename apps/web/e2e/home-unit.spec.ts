import { HELD_FOR_MS, fresh } from "../src/lib/home/last-rule";
import { expect, test } from "@playwright/test";

import type { SlateRow } from "../src/lib/gameday/slate";
import { clockWords, hourAt, lay, margin, onArc, partAt, skyAt, skyGames, until } from "../src/lib/home/day";

const side = (loc: string) => ({ loc, nick: loc, logo: "nba/dal", color: "00538c" });
const game = (over: Partial<SlateRow> = {}): SlateRow =>
  ({ id: 1, league: "nba", day: "2026-12-29", at: "2026-12-30T01:00:00Z", status: "scheduled", tier: 2, tm: [side("Miami"), side("Dallas")], ...over }) as SlateRow;

test("an hour after midnight is still tonight", () => {
  expect(hourAt(Date.parse("2026-12-30T01:30:00Z"))).toBe(19.5);
  expect(hourAt(Date.parse("2026-12-30T07:30:00Z"))).toBe(25.5);
  expect(clockWords(25.5)).toBe("1:30 AM");
  expect(clockWords(12)).toBe("12:00 PM");
});

test("the arc runs edge to edge and is highest in the middle", () => {
  expect(onArc(2).x).toBe(0);
  expect(onArc(30).x).toBe(100);
  expect(onArc(16.5).y).toBeLessThan(onArc(11).y);
});

test("the sky mixes the two it sits between", () => {
  expect(skyAt(5)).toEqual({ under: "dawn", over: "dawn", mix: 1 });
  expect(skyAt(17)).toMatchObject({ over: "sunset", mix: 1 });
  expect(skyAt(25)).toMatchObject({ over: "night", mix: 1 });
});

test("games that start together are lifted apart", () => {
  const e = (key: string, hour: number) => ({ key, hour, title: key, line: "", href: "/" });
  expect(lay([e("b", 19), e("a", 19), e("c", 19.5), e("d", 22)]).map((x) => x.lift)).toEqual([0, 1, 2, 0]);
});

test("only real games with two teams and a time make the arc", () => {
  const rows = [game(), game({ id: 2, status: "canceled" }), game({ id: 3, tbd: true }), game({ id: 4, tm: undefined }), game({ id: 5, day: "2026-12-30" })];
  expect(skyGames(rows, "2026-12-29").map((r) => r.id)).toEqual([1]);
});

test("the margin reads as a sentence", () => {
  expect(margin(game())).toBeNull();
  expect(margin(game({ status: "live", score: { away: 101, home: 96 } } as Partial<SlateRow>))).toBe("Miami by 5");
  expect(margin(game({ status: "live", score: { away: 3, home: 3 } } as Partial<SlateRow>))).toBe("All square");
  expect(margin(game({ status: "final", score: { away: 90, home: 96 } } as Partial<SlateRow>))).toBe("Dallas won by 6");
});

test("time until, and the wall for the hour", () => {
  expect(until(10, 12.5)).toBe("2 hr 30 min");
  expect(until(10, 11)).toBe("1 hr");
  expect([partAt(8), partAt(15), partAt(21), partAt(25)]).toEqual(["morning", "afternoon", "night", "night"]);
});

test("a card's last version shows for 18 hours, then the card waits", () => {
  const at = Date.parse("2026-12-29T22:00:00Z");
  expect(fresh({ v: "a", at }, at + HELD_FOR_MS, HELD_FOR_MS)).toBe("a");
  expect(fresh({ v: "a", at }, at + HELD_FOR_MS + 1, HELD_FOR_MS)).toBeNull();
});
