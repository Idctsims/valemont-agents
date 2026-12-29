import { expect, test } from "@playwright/test";

import type { Play } from "../src/lib/betting/live-bets";
import { addUp, betPlays, diedAt, drawn, faces, grow, lastBy, nightFrom, ticks, timesPut, valueAt, type GraphPlay } from "../src/lib/betting/live-graph";

// The live graph's sums. No page, no server. Every bet here is made up.

const T = Date.parse("2027-01-10T00:00:00Z") / 1000;            // 6 PM Saturday in Chicago
const play = (id: number, at: number, o: Partial<Play> = {}): Play => ({ id, at, m: "L", s: "yes", k: "up", was: 0.4, p: 0.5, d: 1, ...o });

test("bets add up at each instant one of them moved", () => {
  const bets = [{ k: "A", put: 1, opened: T - 100 }, { k: "B", put: 2, opened: T - 90_000 }];
  const lines = { A: [[T + 60, 1.5], [T + 180, 4]] as [number, number][], B: [[T + 60, 3], [T + 120, 2.5]] as [number, number][] };
  // Both moved at T+60: one point, not a half-way one.
  expect(addUp(bets, lines, T - 600)).toEqual([{ t: T + 60, v: 4.5 }, { t: T + 120, v: 4 }, { t: T + 180, v: 6.5 }]);
});

test("before its first worth a bet counts as its stake if placed tonight, else as that worth", () => {
  const lines = { A: [[T + 60, 5]] as [number, number][], B: [[T + 120, 9]] as [number, number][] };
  expect(addUp([{ k: "A", put: 1 }, { k: "B", put: 2, opened: T }], lines, T - 600)[0]).toEqual({ t: T + 60, v: 7 });
  expect(addUp([{ k: "A", put: 1 }, { k: "B", put: 2, opened: T - 90_000 }], lines, T - 600)[0]).toEqual({ t: T + 60, v: 14 });
});

test("a bet that lost stays in the graph and drops to nothing", () => {
  const lines = { A: [[T, 5], [T + 60, 6], [T + 400, 7]] as [number, number][], B: [[T, 1]] as [number, number][] };
  expect(addUp([{ k: "A", put: 1, died: T + 300 }, { k: "B", put: 1 }], lines, T).map((p) => p.v)).toEqual([6, 7, 1]);
});

test("a bet dies on the miss it couldn't afford, else when Kalshi closed it", () => {
  const legs = [{ m: "L", side: "yes" }, { m: "M", side: "yes" }];
  const plays = [play(1, T + 50, { m: "M", k: "out" }), play(2, T + 10, { k: "out" }), play(3, T + 5, { m: "Z", k: "out" })];
  expect(diedAt(legs, 0, plays, T + 99)).toBe(T + 10);
  expect(diedAt(legs, 1, plays, T + 99)).toBe(T + 50);
  expect(diedAt(legs, 2, plays, T + 99)).toBe(T + 99);
  expect(diedAt(legs, 0, plays, T + 5)).toBe(T + 5);
});

test("a new worth goes on the end once", () => {
  const lines = { A: [[T, 5]] as [number, number][] };
  expect(grow(lines, { A: { at: T + 60, w: 5 } })).toBe(lines);
  expect(grow(lines, { A: { at: T - 60, w: 6 } })).toBe(lines);
  expect(grow(lines, { A: { at: T + 60 } })).toBe(lines);
  expect(grow(lines, { A: { at: T + 60, w: 6 }, B: { at: T, w: 1 } })).toEqual({ A: [[T, 5], [T + 60, 6]], B: [[T, 1]] });
  expect(lines.A).toHaveLength(1);
});

test("the graph starts half an hour before the first game, holds flat, and ends on the worth now", () => {
  const pts = [{ t: T, v: 1 }, { t: T + 7200, v: 2 }, { t: T + 7260, v: 3 }];
  expect(drawn(pts, [T + 7000, undefined, T + 9000], { t: T + 7500, v: 4 })).toEqual([
    { t: T + 5200, v: 1 }, { t: T + 7140, v: 1 }, { t: T + 7200, v: 2 }, { t: T + 7260, v: 3 }, { t: T + 7440, v: 3 }, { t: T + 7500, v: 4 }]);
  expect(drawn(pts, [T - 50], { t: T + 7300, v: 3 })![0]).toEqual({ t: T, v: 1 });
  expect(drawn(pts.slice(0, 1), [], { t: T + 60, v: 1 })).toBeNull();
});

test("reading a time off the line", () => {
  const pts = [{ t: T, v: 1 }, { t: T + 100, v: 3 }];
  expect([T - 5, T, T + 50, T + 100, T + 500].map((t) => valueAt(pts, t))).toEqual([1, 1, 2, 3, 3]);
});

test("the biggest moves get the faces, with room between them", () => {
  const plays = [play(1, T, { d: 1 }), play(2, T + 10, { d: -9 }), play(3, T + 100, { d: 4 }), play(4, T + 200, { d: 0.1 })];
  const x = (t: number) => t - T;
  expect(faces(plays, x, 34, 8).map((p) => p.id)).toEqual([2, 3]);
  expect(faces(plays, x, 34, 1).map((p) => p.id)).toEqual([2]);
  expect(faces([], x, 34, 8)).toEqual([]);
  expect(lastBy(plays, T + 150)?.id).toBe(3);
  expect(lastBy(plays, T - 1)).toBeUndefined();
});

test("round times along the bottom, in Chicago", () => {
  expect(ticks(T - 600, T + 3 * 3600).map((x) => x.text)).toEqual(["6 PM", "7 PM", "8 PM", "9 PM"]);
  expect(ticks(T, T + 8 * 3600).map((x) => x.text)).toEqual(["6 PM", "8 PM", "10 PM", "Sun", "2 AM"]);
  expect(ticks(T, T + 20 * 86_400).length).toBeLessThanOrEqual(5);
});

test("the night starts at six in the morning, summer and winter", () => {
  const six = (iso: string) => new Date(nightFrom(Date.parse(iso) / 1000) * 1000).toISOString();
  expect(six("2027-01-10T04:00:00Z")).toBe("2027-01-09T12:00:00.000Z");
  expect(six("2027-01-10T11:59:00Z")).toBe("2027-01-09T12:00:00.000Z");
  expect(six("2027-01-10T12:01:00Z")).toBe("2027-01-10T12:00:00.000Z");
  expect(six("2027-07-10T04:00:00Z")).toBe("2027-07-09T11:00:00.000Z");
});

test("against what was put in", () => {
  expect([0, 0.5, 0.99, 1, 1.04, 1.06, 2, 2.44, 12.4].map((v) => timesPut(v, 1))).toEqual([
    "less than what you put in", "less than what you put in", "less than what you put in", "what you put in", "what you put in",
    "1.1 times what you put in", "2 times what you put in", "2.4 times what you put in", "12 times what you put in"]);
});

test("one bet's plays carry what they did to that bet, when it can be told", () => {
  const line = [[T, 1], [T + 60, 3], [T + 120, 2]];
  const out: GraphPlay[] = betPlays(line, [play(1, T + 60), play(2, T + 120), play(3, T + 120), play(4, T + 500)].map((p) => ({ ...p, d: undefined })));
  expect(out.map((p) => p.d)).toEqual([2, undefined, undefined, undefined]);
  expect(betPlays(null, [])).toEqual([]);
});
