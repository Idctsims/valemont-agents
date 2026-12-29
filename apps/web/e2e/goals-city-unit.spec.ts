import { expect, test } from "@playwright/test";

import {
  byMonth, countsToward, floorsOf, ideas, kindOf, litOf, percent, statusText, stepOf, streak, targetFrom, weekDots,
} from "../src/lib/goals/city";
import type { Goal } from "../src/lib/goals/types";

const goal = (over: Partial<Goal>): Goal => ({
  id: "a1", title: "g", notes: null, horizon: "weekly", area: null, period_start: "2026-12-28", status: "open",
  carried_from: null, carry_count: 0, venture_id: null, sort_order: 0, created_at: "2026-12-28T12:00:00Z",
  completed_at: null, moved: false, target: 1, progress: 0, ...over,
});

test("what a goal is about", () => {
  expect(kindOf("Treadmill")).toBe("move");
  expect(kindOf("Journal every night")).toBe("journal");
  expect(kindOf("Drink water")).toBe("water");
  expect(kindOf("Finish the thing", "money")).toBe("money");
  expect(kindOf("Finish the thing")).toBe("other");
});

test("the count in the words, never a time, date or year", () => {
  expect(targetFrom("Gym 4 times")).toBe(4);
  expect(targetFrom("Save $800")).toBe(800);
  expect(targetFrom("Save $2,000")).toBe(2000);
  expect(targetFrom("Call by 5pm")).toBe(1);
  expect(targetFrom("File taxes for 2026")).toBe(1);
  expect(targetFrom("Send the deck")).toBe(1);
  expect(targetFrom("Up by 6")).toBe(1);
});

test("one tap adds a sensible amount", () => {
  expect([4, 20, 50, 100, 800].map(stepOf)).toEqual([1, 1, 5, 5, 80]);
});

test("windows light with progress, and any start shows", () => {
  const g = goal({ target: 100, progress: 1 });
  expect(litOf(g, 16)).toBe(1);
  expect(litOf(goal({}), 16)).toBe(0);
  expect(litOf(goal({ status: "done" }), 16)).toBe(16);
  expect(percent(goal({ target: 4, progress: 3 }))).toBe(75);
  expect(floorsOf(g)).toBeGreaterThanOrEqual(7);
  expect(statusText(goal({ title: "Save $800", target: 800, progress: 80 }))).toBe("$80 of $800");
});

test("a streak survives today being open, and breaks on a missed day", () => {
  const today = "2026-12-29";
  expect(streak(new Set(["2026-12-28", "2026-12-27"]), today)).toBe(2);
  expect(streak(new Set(["2026-12-29", "2026-12-28"]), today)).toBe(2);
  expect(streak(new Set(["2026-12-27"]), today)).toBe(0);
  const dots = weekDots(new Set(["2026-12-28"]), today);
  expect(dots.map((d) => d.on)).toEqual([true, false, false, false, false, false, false]);
  expect(dots.findIndex((d) => d.today)).toBe(1);
});

test("a daily moves this week's matching count", () => {
  const gym = goal({ title: "Gym 4 times", target: 4, progress: 3 });
  expect(countsToward("Treadmill", [gym])).toBe(gym);
  expect(countsToward("Journal", [gym])).toBeNull();
  expect(countsToward("Treadmill", [{ ...gym, progress: 4 }])).toBeNull();
  expect(countsToward("Treadmill", [{ ...gym, progress: 4 }], false)).not.toBeNull();
  expect(countsToward("Treadmill", [{ ...gym, progress: 0 }], false)).toBeNull();
});

test("ideas are real next steps, not ones already up", () => {
  const v = [{ id: "v1", name: "Sail Beach Club", next_action: "Send the deck" }, { id: "v2", name: "Other", next_action: null }];
  const last = [goal({ title: "Gym 4 times", status: "done" }), goal({ title: "Skipped", status: "dropped" })];
  expect(ideas(v, last, []).map((i) => i.title)).toEqual(["Send the deck", "Gym 4 times"]);
  expect(ideas(v, last, [goal({ title: "send the deck" })]).map((i) => i.title)).toEqual(["Gym 4 times"]);
});

test("the year by month, in Chicago", () => {
  // 03:00 UTC on Dec 1 is still Nov 30 in Chicago.
  const m = byMonth([goal({ status: "done", completed_at: "2026-12-01T03:00:00Z" }), goal({ status: "done", completed_at: "2025-12-05T12:00:00Z" })], 2026);
  expect(m[10]).toHaveLength(1);
  expect(m[11]).toHaveLength(0);
});
