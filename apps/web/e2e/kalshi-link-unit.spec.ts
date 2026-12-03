import { expect, test } from "@playwright/test";

import { canAsk, comboKalshiUrl, legKalshiUrl, parsePlaced, placedText, seriesOf } from "../src/lib/betting/kalshi-link";

// Opening a parlay on Kalshi (db/104): each leg's market page, and the owner's
// "placed on Kalshi" amounts. No page, no server.

test("a leg's series and its kalshi.com page", () => {
  expect(seriesOf("KXNBAGAME-26DEC03LALBOS")).toBe("KXNBAGAME");
  expect(legKalshiUrl("KXNBAGAME-26DEC03LALBOS")).toBe(
    "https://kalshi.com/markets/kxnbagame/kxnbagame/kxnbagame-26dec03lalbos",
  );
  expect(seriesOf("KXABC")).toBe("KXABC");
  expect(legKalshiUrl("KXABC")).toBe("https://kalshi.com/markets/kxabc/kxabc/kxabc");
});

// The Kalshi app's own share form for a combo (an owner's shared link, Dec 3):
// /markets/<series>/<slug>/<EVENT>?marketTicker=<MARKET>. Tapped on the owner's
// phone it opened link 151's 4 legs in the Kalshi app; on the website it lands on
// the combo builder with all 4 in the slip. Without marketTicker the app showed one
// leg, and /combos?marketTicker= opened the app's Combos tab empty. We have no game
// slug, so the series stands in (the app and the site ignore it). Tickers keep case.
test("a combo's kalshi.com page: the app's share form, with its market ticker", () => {
  expect(comboKalshiUrl("KXMVECROSSCATEGORY-S2026YH6ND6PF5JOS2ILT", "KXMVECROSSCATEGORY-S2026YH6ND6PF5JOS2ILT-27XLECBVN"))
    .toBe("https://kalshi.com/markets/kxmvecrosscategory/kxmvecrosscategory/KXMVECROSSCATEGORY-S2026YH6ND6PF5JOS2ILT"
      + "?marketTicker=KXMVECROSSCATEGORY-S2026YH6ND6PF5JOS2ILT-27XLECBVN");
  expect(comboKalshiUrl("KXMVETEST-S1", "KXMVETEST-S1-M1&x=1"))
    .toBe("https://kalshi.com/markets/kxmvetest/kxmvetest/KXMVETEST-S1?marketTicker=KXMVETEST-S1-M1%26x%3D1");
});

test("the placed amounts: both optional, stake $0.01 to $10,000, payout more than the stake", () => {
  expect(parsePlaced("", "")).toEqual({ stake: null, payout: null });
  expect(parsePlaced("5", "40")).toEqual({ stake: 5, payout: 40 });
  expect(parsePlaced(" 5.005 ", "$40")).toEqual({ stake: 5.01, payout: 40 });
  expect(parsePlaced("5", "")).toEqual({ stake: 5, payout: null });
  expect(parsePlaced("", "40")).toEqual({ stake: null, payout: 40 });
  expect(parsePlaced("5", "4")).toEqual({ error: "Payout if it hits has to be more than the stake." });
  expect(parsePlaced("5", "5")).toEqual({ error: "Payout if it hits has to be more than the stake." });
  expect(parsePlaced("0", "")).toEqual({ error: "Stake $0.01 to $10,000." });
  expect(parsePlaced("20000", "")).toEqual({ error: "Stake $0.01 to $10,000." });
  expect(parsePlaced("five", "")).toEqual({ error: "Stake $0.01 to $10,000." });
  expect(parsePlaced("", "0")).toEqual({ error: "Payout if it hits: up to $1,000,000." });
  expect(parsePlaced("", "2000000")).toEqual({ error: "Payout if it hits: up to $1,000,000." });
});

test("the placed line", () => {
  expect(placedText({ stake: 5, payout: 40, afterStart: false })).toBe("Placed on Kalshi · $5.00 to pay $40.00");
  expect(placedText({ stake: null, payout: null, afterStart: false })).toBe("Placed on Kalshi");
  expect(placedText({ stake: 5, payout: null, afterStart: true })).toBe("Placed on Kalshi · $5.00 · marked after start");
  expect(placedText({ stake: null, payout: 40, afterStart: false })).toBe("Placed on Kalshi · pays $40.00");
  expect(placedText({ stake: 1250, payout: 9000.5, afterStart: false })).toBe(
    "Placed on Kalshi · $1,250.00 to pay $9,000.50",
  );
});

test("asking again: never while one is queued or answered; after a refusal or a failure, yes", () => {
  expect(canAsk(null)).toBe(true);
  expect(canAsk({ id: 1, status: "queued" })).toBe(false);
  expect(canAsk({ id: 1, status: "answered", url: "https://kalshi.com/markets/a/a/a" })).toBe(false);
  // "Kalshi key not set" before the owner sets the key, a 429, a list that missed: all pass later.
  expect(canAsk({ id: 1, status: "refused", reason: "Kalshi key not set" })).toBe(true);
  expect(canAsk({ id: 1, status: "failed", reason: "key revoked or invalid" })).toBe(true);
});
