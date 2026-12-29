import { existsSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { NAV, isActive } from "../src/lib/nav";
import { DEFAULT_BAR, TRAY_PAGES, pageAt, parseBar } from "../src/lib/trays";

test("every built pillar has a place in the trays, and every page has its picture", () => {
  const hrefs = TRAY_PAGES.map((p) => p.href);
  for (const p of NAV.flatMap((g) => g.pillars).filter((p) => p.built)) {
    expect(hrefs.some((h) => isActive(p.href, h) || isActive(h, p.href)), p.name).toBe(true);
  }
  for (const p of TRAY_PAGES) expect(existsSync(join(__dirname, "..", "public", p.art)), p.art).toBe(true);
  expect(new Set(TRAY_PAGES.map((p) => p.id)).size).toBe(TRAY_PAGES.length);
});

test("a path belongs to its page; the Lookbook owns everything under it", () => {
  expect(pageAt("/")?.id).toBe("home");
  expect(pageAt("/betting/props")?.id).toBe("bet");
  expect(pageAt("/lookbook/fits/3")?.id).toBe("look");
  expect(pageAt("/settings/health")).toBeNull();
});

test("the bar is three known pages, never Wags; anything else is the default", () => {
  expect(parseBar("news.bet.scr")).toEqual(["news", "bet", "scr"]);
  for (const bad of [undefined, "", "home.goals", "home.home.goals", "home.wags.goals", "home.goals.vent.cap", "x.y.z"])
    expect(parseBar(bad)).toEqual(DEFAULT_BAR);
});
