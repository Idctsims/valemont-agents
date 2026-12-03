import { expect, test } from "@playwright/test";

import { sideValues, yesValue } from "../src/lib/betting/kalshi-settled-parse";
import { matchesStatus, stage, withSettled, type ParlayTicket } from "../src/lib/betting/parlays";

// "Lost" as soon as a leg loses (owner, Dec 3): Kalshi settles each leg's market
// about an hour after its game, long before the ticket's own settlement (P2.1 §5:
// after its LAST leg's expected expiration). Display only: the record, its
// outcome and its pnl, still come from the resolution. No page, no server.

test("a market's YES value once Kalshi has settled it; nothing before", () => {
  expect(yesValue({ status: "finalized", result: "no" })).toBe(0);
  expect(yesValue({ status: "settled", result: "yes" })).toBe(1);
  expect(yesValue({ status: "finalized", result: "yes", settlement_value_dollars: "1.0000" })).toBe(1);
  // A fair-price settlement (a postponement): Kalshi's own value.
  expect(yesValue({ status: "finalized", result: "scalar", settlement_value_dollars: "0.5600" })).toBe(0.56);
  expect(yesValue({ status: "active", result: "" })).toBeNull();
  expect(yesValue({ status: "closed", result: "" })).toBeNull();
  expect(yesValue({ status: "determined", result: "no" })).toBeNull();
  expect(yesValue({ status: "finalized", result: "" })).toBeNull();
  expect(yesValue({ status: "finalized", result: "scalar", settlement_value_dollars: "nope" })).toBeNull();
});

test("each leg's side value, in the ticket's leg order; a NO leg is one minus YES", () => {
  const legs = [{ market_ticker: "A", side: "yes" }, { market_ticker: "B", side: "no" }, { market_ticker: "C", side: "no" }];
  expect(sideValues(legs, { A: 1, B: 1 })).toEqual([1, 0, null]);
  expect(sideValues(legs, { B: 0.56 })).toEqual([null, 0.44, null]);
  expect(sideValues([{ side: "yes" }, null, "x"], { A: 1 })).toEqual([null, null, null]);
});

const OPEN: ParlayTicket = {
  id: 7, tier: "mid", scope: "sport", sport: "Soccer", rv: "P2.1", slot: "10:45", at: 0, stake: 10, pays: 80,
  legs: [{ side: "yes", label: "A", start: 100 }, { side: "no", label: "B", start: 100 }, { side: "yes", label: "C", start: 9e9 }],
};

test("a settled losing leg marks an open ticket lost; the record's own results win", () => {
  const t = withSettled(OPEN, [1, 0, null]);
  expect(t.legs.map((l: ParlayTicket["legs"][number]) => l.res)).toEqual([1, 0, undefined]);
  expect(t.lost).toBe(true);
  expect(t.outcome).toBeUndefined();
  expect(stage(t, 200)).toBe("done");
  expect(matchesStatus(t, "open")).toBe(false);
  expect(matchesStatus(t, "miss")).toBe(true);

  const won = withSettled(OPEN, [1, 1, null]);
  expect(won.lost).toBeFalsy();
  expect(stage(won, 200)).toBe("live");
  expect(matchesStatus(won, "open")).toBe(true);

  // A leg the record already settled keeps its value.
  const rec = { ...OPEN, legs: [{ ...OPEN.legs[0], res: 1 }, ...OPEN.legs.slice(1)] };
  expect(withSettled(rec, [0, null, null]).legs[0].res).toBe(1);
  // A settled ticket is the record's: never re-marked.
  const done = { ...OPEN, outcome: "miss" as const };
  expect(withSettled(done, [0, 0, 0])).toBe(done);
  // Nothing known: the same ticket.
  expect(withSettled(OPEN, undefined)).toBe(OPEN);
});
