import { expect, test } from "@playwright/test";

import { legKalshiUrl, parsePlaced, placedText, seriesOf } from "../src/lib/betting/kalshi-link";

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
