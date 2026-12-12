import { expect, test } from "@playwright/test";

import { SHARE_MAX, readyText, sendStatus, shareText, timingText, togglePick, wantsLink } from "../src/lib/betting/parlay-share";
import type { ParlayGame, ParlayLeg, ParlayTicket } from "../src/lib/betting/parlays";
import { buildCsp } from "../src/lib/csp";
import { capRedraws } from "../src/lib/betting/share-image";

// Sharing several parlays (docs/superpowers/specs/2026-12-07-parlays-share-design.md):
// the message text and the pick cap. No page, no server.

const NBA: ParlayGame = {
  lg: "nba", st: "pre",
  away: { abbr: "DET", loc: "Detroit", nick: "Pistons" },
  home: { abbr: "ORL", loc: "Orlando", nick: "Magic" },
};
const prop = (o: Partial<ParlayLeg> = {}): ParlayLeg => ({
  side: "yes", label: "Jalen Suggs: 1+ threes (DET Pistons at ORL Magic)", kind: "prop", who: "Jalen Suggs",
  stat: "threes", line: 0.5, team: "ORL", sd: "home", g: 1, start: 1000, ...o,
});
const ticket = (o: Partial<ParlayTicket> = {}): ParlayTicket => ({
  id: 1, tier: "safer", scope: "sport", sport: "NBA", rv: "P2.1", slot: "10:45", at: 0,
  stake: 41.34, pays: 120.5, combo: "fits", legs: [prop()], ...o,
});
const URL1 = "https://kalshi.com/markets/x/x/E?marketTicker=M";

test.describe("the share message", () => {
  test("a header, one block per ticket, legs in the app's words, the link or none", () => {
    const text = shareText("2026-12-07",
      [ticket({ id: 1, tier: "mid" }), ticket({ id: 2, tier: "lotto", combo: "too_many" })],
      { "1": NBA }, { 1: URL1 });
    expect(text.split("\n")[0]).toBe("Valemont parlays · Mon Dec 7");
    expect(text).toContain("1) Mid · NBA · 1 leg · ×");
    expect(text).toContain("• Jalen Suggs: 1+ threes (Detroit at Orlando)");
    expect(text).toContain(URL1);
    expect(text).toContain("2) Lotto · NBA · 1 leg");
    expect(text).toContain("Not one Kalshi combo: add the legs by hand");
  });

  test("a fitting ticket whose link didn't come back is not called 'not one combo'", () => {
    const text = shareText("2026-12-07", [ticket({ combo: "fits" })], { "1": NBA }, {});
    expect(text).not.toContain("Not one Kalshi combo");
    expect(text).toContain("No Kalshi link this time: add the legs by hand");
  });

  test("never money, paper or a stake", () => {
    const text = shareText("2026-12-07", [ticket({ outcome: "hit", paid: 120.5, pnl: 1.9 })], { "1": NBA }, {});
    expect(text).not.toMatch(/\$|PAPER|paper|stake|to win/i);
  });

  test("a cross-sport ticket says so, and several legs count as legs", () => {
    const text = shareText("2026-12-07", [ticket({ scope: "cross_sport", sport: undefined, legs: [prop(), prop({ line: 2.5 })] })],
      { "1": NBA }, {});
    expect(text).toContain("1) Safer · Cross-sport · 2 legs · ×");
    expect(text).toContain("• Jalen Suggs: 3+ threes (Detroit at Orlando)");
  });
});

test.describe("the bar's words", () => {
  test("ready says how many links didn't come back", () => {
    expect(readyText(3, 3)).toBe("Ready to send.");
    expect(readyText(5, 3)).toBe("Ready. 2 of 5 Kalshi links didn't come back.");
    expect(readyText(0, 0)).toBe("Ready to send.");
  });

  test("a cancelled sheet stays ready; a download says so", () => {
    expect(sendStatus("cancelled")).toBeNull();
    expect(sendStatus("shared")).toBe("Sent. If the links didn't go, copy the message.");
    expect(sendStatus("downloaded")).toBe("Picture downloaded, message copied.");
  });
});

test.describe("where the picture's time went (Dec 7, a diagnostic)", () => {
  test("total, then each step in seconds, slowest first, and the photos that failed", () => {
    expect(timingText({ total: 9412, photos: 7104, steps: { fonts: 210, embed: 1500, draw: 400, wait: 30 }, failed: 1 }))
      .toBe("Picture 9.4 s: photos 7.1 · embed 1.5 · draw 0.4 · fonts 0.2 · 1 photo failed");
  });
  test("steps under 0.05 s and no failures are left out", () => {
    expect(timingText({ total: 820, photos: 600, steps: { fonts: 20, draw: 150 }, failed: 0 }))
      .toBe("Picture 0.8 s: photos 0.6 · draw 0.2");
  });
});

test.describe("Safari's redraws, capped (Dec 12, stuck on Making the picture)", () => {
  test("the library counts every image; it reads back at most 3", () => {
    const context = { drawImageCount: 0 };
    capRedraws(context);
    for (let i = 0; i < 26; i++) context.drawImageCount++;
    expect(context.drawImageCount).toBe(3);
    context.drawImageCount = 0;
    context.drawImageCount++;
    expect(context.drawImageCount).toBe(1);
  });

  test("a library without the count fails loudly", () => {
    expect(() => capRedraws({} as { drawImageCount: number })).toThrow(/capture library changed/);
  });
});

test.describe("the page's rules", () => {
  test("the CSP lets the share picture fetch ESPN's images, and only ESPN's CDN", () => {
    const csp = buildCsp("n0nce", { dev: false, https: true });
    const connect = /connect-src ([^;]*)/.exec(csp)?.[1] ?? "";
    expect(connect.split(" ")).toContain("https://a.espncdn.com");
    expect(connect).not.toMatch(/\*\.espncdn|https:\/\/\*|espn\.com/);
  });
});

test.describe("picking", () => {
  test("stops at the cap and toggles off", () => {
    let s = new Set<number>();
    for (let i = 1; i <= SHARE_MAX + 1; i++) s = togglePick(s, i);
    expect(SHARE_MAX).toBe(20);
    expect(s.size).toBe(20);
    expect(s.has(21)).toBe(false);
    expect(togglePick(s, 5).has(5)).toBe(false);
    expect(s.has(5)).toBe(true);
  });

  test("only a ticket that fits as one combo asks Kalshi", () => {
    expect(wantsLink(ticket({ combo: "fits" }), 500)).toBe(true);
    expect(wantsLink(ticket({ combo: "too_many" }), 500)).toBe(false);
    expect(wantsLink(ticket({ combo: undefined }), 500)).toBe(false);
  });

  test("a ticket under way or settled never asks Kalshi (the Get Kalshi link button's rule)", () => {
    expect(wantsLink(ticket({ combo: "fits" }), 1000)).toBe(false);
    expect(wantsLink(ticket({ combo: "fits", outcome: "miss" }), 500)).toBe(false);
    expect(wantsLink(ticket({ combo: "fits", lost: true }), 500)).toBe(false);
  });
});
