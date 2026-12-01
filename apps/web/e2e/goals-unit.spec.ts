// Goals and navigation logic, no browser and no server: the period maths
// (must agree with db/021), the week strip, the cap message, and the nav
// registry's "only built pages render" rule. Run: pnpm test:unit

import { expect, test } from "@playwright/test";

import {
  addDays,
  isoWeek,
  isoWeekLabel,
  localToday,
  longDate,
  monthStart,
  periodFor,
  weekRange,
  weekStamp,
  weekStart,
} from "../src/lib/goals/period";
import {
  countLabel,
  holdsSlot,
  isFolded,
  ordered,
  overCapMessage,
  segments,
  weekTally,
  type Goal,
} from "../src/lib/goals/types";
import { NAV, SYSTEM_PAGES, builtGroups, isActive } from "../src/lib/nav";

function goal(over: Partial<Goal>): Goal {
  return {
    id: crypto.randomUUID(),
    title: "g",
    notes: null,
    horizon: "weekly",
    area: null,
    period_start: "2026-10-05",
    status: "open",
    carried_from: null,
    carry_count: 0,
    venture_id: null,
    sort_order: 0,
    created_at: "2026-10-05T12:00:00Z",
    completed_at: null,
    moved: false,
    ...over,
  };
}

test.describe("periods", () => {
  test("week starts on Monday, month on the 1st, long term has none", () => {
    expect(weekStart("2026-10-09")).toBe("2026-10-05"); // Friday
    expect(weekStart("2026-10-05")).toBe("2026-10-05"); // Monday
    expect(weekStart("2026-10-11")).toBe("2026-10-05"); // Sunday
    expect(weekStart("2026-11-01")).toBe("2026-10-26"); // Sunday the 1st
    expect(monthStart("2026-10-09")).toBe("2026-10-01");
    expect(periodFor("weekly", "2026-10-09")).toBe("2026-10-05");
    expect(periodFor("monthly", "2026-10-09")).toBe("2026-10-01");
    expect(periodFor("long_term", "2026-10-09")).toBeNull();
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
  });

  test("local today is the owner's date, not UTC's", () => {
    // 04:30 UTC on the 12th is still the 11th in Chicago (CDT, UTC-5).
    expect(localToday(new Date("2026-10-12T04:30:00Z"))).toBe("2026-10-11");
    expect(localToday(new Date("2026-10-12T05:30:00Z"))).toBe("2026-10-12");
    // After DST ends (CST, UTC-6).
    expect(localToday(new Date("2026-11-02T05:30:00Z"))).toBe("2026-11-01");
  });

  test("ISO weeks, including the year boundary", () => {
    expect(isoWeek("2026-10-09")).toEqual({ year: 2026, week: 41 });
    expect(isoWeekLabel("2026-01-01")).toBe("2026-W01"); // Thursday
    expect(isoWeekLabel("2027-01-01")).toBe("2026-W53"); // Friday: 2026 has 53 weeks
    expect(isoWeekLabel("2021-01-03")).toBe("2020-W53");
  });

  test("week stamp: ISO week and calendar quarter", () => {
    expect(weekStamp("2026-10-09")).toBe("Week 41 · Q4");
    expect(weekStamp("2026-01-01")).toBe("Week 1 · Q1");
    expect(weekStamp("2026-06-30")).toBe("Week 27 · Q2");
  });

  test("labels", () => {
    expect(longDate("2026-10-09")).toBe("Friday, October 9");
    expect(weekRange("2026-10-05")).toBe("Oct 5 – 11");
    expect(weekRange("2026-09-28")).toBe("Sep 28 – Oct 4");
  });
});

test.describe("the week strip and the cap", () => {
  test("ten slots: done, then open, then unused", () => {
    const s = segments([goal({ status: "open" }), goal({ status: "done" }), goal({ status: "dropped" })], "live");
    expect(s).toEqual(["done", "open", ...Array(8).fill("empty")]);
  });

  test("a goal moved on frees its slot", () => {
    const moved = goal({ moved: true });
    expect(holdsSlot(moved)).toBe(false);
    expect(segments([moved], "live")).toEqual(Array(10).fill("empty"));
  });

  test("past ten the strip grows and the warning appears at eleven", () => {
    const eleven = Array.from({ length: 11 }, () => goal({}));
    expect(segments(eleven, "live")).toHaveLength(11);
    expect(overCapMessage(10)).toBeNull();
    expect(overCapMessage(11)).toBe("11 of 10. Something's not getting done.");
  });

  test("history: done filled, carried outlined, dropped hollow", () => {
    const s = segments(
      [goal({ status: "dropped" }), goal({ moved: true }), goal({ status: "done" })],
      "history",
    );
    expect(s.slice(0, 3)).toEqual(["done", "carried", "dropped"]);
  });

  test("the slot rule on the seeded week: dropped and moved-on hold no slot", () => {
    // screens.spec's seed: 8 open (one carried in), 2 done, 1 dropped, 1 moved on.
    const week = [
      ...Array.from({ length: 7 }, () => goal({})),
      goal({ carried_from: "x", carry_count: 2 }),
      goal({ status: "done" }),
      goal({ status: "done" }),
      goal({ status: "dropped" }),
      goal({ moved: true }),
    ];
    const t = weekTally(week);
    expect(t).toEqual({ done: 2, held: 10 });
    expect(countLabel(t.done, t.held)).toBe("2 done · 10 of 10");
    expect(segments(week, "live").filter((s) => s === "empty")).toHaveLength(0);
    expect(overCapMessage(t.held)).toBeNull();

    // One open fewer: 9 of 10, one free slot.
    const nine = week.slice(1);
    expect(countLabel(weekTally(nine).done, weekTally(nine).held)).toBe("2 done · 9 of 10");
    expect(segments(nine, "live").filter((s) => s === "empty")).toHaveLength(1);

    // An 11th that holds a slot warns; an 11th that is dropped does not.
    expect(overCapMessage(weekTally([...week, goal({})]).held)).not.toBeNull();
    expect(overCapMessage(weekTally([...week, goal({ status: "dropped" })]).held)).toBeNull();
  });

  test("count label: done, then held of the cap", () => {
    expect(countLabel(2, 6)).toBe("2 done · 6 of 10");
    expect(countLabel(0, 11)).toBe("0 done · 11 of 10");
  });

  test("dropped and moved-on goals fold away; open and done stay", () => {
    expect(isFolded(goal({ status: "dropped" }))).toBe(true);
    expect(isFolded(goal({ moved: true }))).toBe(true);
    expect(isFolded(goal({ status: "done" }))).toBe(false);
    expect(isFolded(goal({}))).toBe(false);
  });

  test("rows order open, done, dropped, moved", () => {
    const list = ordered([
      goal({ title: "moved", moved: true }),
      goal({ title: "dropped", status: "dropped" }),
      goal({ title: "done", status: "done" }),
      goal({ title: "open" }),
    ]);
    expect(list.map((g) => g.title)).toEqual(["open", "done", "dropped", "moved"]);
  });
});

test.describe("navigation registry", () => {
  test("holds all sixteen pillars in the brief's five groups", () => {
    expect(NAV.map((g) => g.name)).toEqual(["Command", "Culture", "Tech", "Sports", "Crypto"]);
    expect(NAV.flatMap((g) => g.pillars.map((p) => p.n))).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
  });

  test("only built pages render: today, Home, Goals, News, Morning brief, Wags, Ventures HQ, Capital Tracker, The Arsenal, Screening Room, Tech Hub, Sports News, Game Day and Betting", () => {
    expect(builtGroups()).toEqual([
      {
        key: "command",
        name: "Command",
        pages: [
          { label: "Home", href: "/" },
          { label: "Goals", href: "/goals" },
          { label: "News", href: "/news" },
          { label: "Morning brief", href: "/brief" },
          { label: "Wags", href: "/wags" },
          { label: "Ventures HQ", href: "/ventures" },
          { label: "Capital Tracker", href: "/capital" },
        ],
      },
      // Chat 5 Phase 1 (The Arsenal); Chat 4 Phase 3 (Screening Room).
      { key: "culture", name: "Culture", pages: [{ label: "The Arsenal", href: "/arsenal" },
                                                 { label: "Screening Room", href: "/screening" },
                                                 // Fit Lab 6.1 (db/096), on the nav by the owner's call, Dec 1.
                                                 { label: "The Lookbook", href: "/lookbook/rack" },
                                                 { label: "Fits", href: "/lookbook/fits" },
                                                 { label: "Inspo", href: "/lookbook/inspo" },
                                                 // Spaces & Gear (db/101).
                                                 { label: "Spaces & Gear", href: "/lookbook/things" },
                                                 // Fit Lab 6.5 (db/100).
                                                 { label: "Style DNA", href: "/lookbook/style" },
                                                 { label: "Size profile", href: "/lookbook/profile" }] },
      // Chat 4 Phase 1.
      { key: "tech", name: "Tech", pages: [{ label: "Tech Hub", href: "/tech" }] },
      // Chat 3 Phase 3 (Sports News); Chat 7 Phase 3 (Game Day); Chat 8 Phase 1 (Betting).
      { key: "sports", name: "Sports", pages: [{ label: "Sports News", href: "/sports" },
                                               { label: "Game Day", href: "/gameday" },
                                               { label: "Betting", href: "/betting" }] },
    ]);
    const unbuilt = NAV.flatMap((g) => g.pillars.filter((p) => !p.built).map((p) => p.href));
    const shown = builtGroups().flatMap((g) => g.pages.map((p) => p.href));
    expect(unbuilt.filter((h) => shown.includes(h))).toEqual([]);
    expect(SYSTEM_PAGES.map((p) => p.href)).toEqual([
      "/settings/health", "/settings/sources", "/settings/feed",
      "/settings/inbox", // Fit Lab 6.1 (db/096): the Shortcut's tokens; the Lookbook itself is a pillar (Dec 1)
      "/onboarding", "/design",
    ]);
  });

  test("/ is active only on itself", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/goals", "/")).toBe(false);
    expect(isActive("/goals", "/goals")).toBe(true);
    expect(isActive("/settings/health", "/settings")).toBe(true);
  });
});
