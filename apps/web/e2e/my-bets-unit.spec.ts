import { expect, test } from "@playwright/test";

import {
  dayName, legWords, missWords, money, parseMyBets, price, signedMoney, stateLine, statusWord, subtitle, ticketWords, title,
  type MyBet,
} from "../src/lib/betting/my-bets";

// My Bets' pure logic (docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md
// §5): real money in words. The database does the arithmetic. No page, no server.

const bet = (o: Partial<MyBet> = {}): MyBet => ({
  k: "KXNBAGAME-X", st: "won", s: "yes", t: "Lakers at Suns", l: "Lakers", n: 10, px: 0.4, fees: 0.17,
  staked: 4.17, back: 10, pl: 5.83, ...o,
});
const ZERO = { pl: 0, staked: 0, back: 0, fees: 0, n: 0, won: 0 };

test("real money always shows its cents, with a real minus", () => {
  expect(money(120)).toBe("$120.00");
  expect(money(1234.5)).toBe("$1,234.50");
  expect(signedMoney(21.2)).toBe("+$21.20");
  expect(signedMoney(-3)).toBe("−$3.00");
  expect(signedMoney(0)).toBe("$0.00");
  expect(signedMoney(-0.004)).toBe("$0.00");
});

test("the average price, in cents", () => {
  expect(price(0.4)).toBe("40¢");
  expect(price(0.115)).toBe("11.5¢");
  expect(price(undefined)).toBe("unknown");
});

test("a bet is named by its side, or by its ticker when Kalshi gave no words", () => {
  expect(title(bet())).toBe("Lakers");
  expect(subtitle(bet())).toBe("Yes · Lakers at Suns");
  expect(title(bet({ l: "Tie", s: "no" }))).toBe("Tie");
  expect(subtitle(bet({ l: "Tie", s: "no" }))).toBe("No · Lakers at Suns");
  expect(title(bet({ t: undefined, l: undefined }))).toBe("KXNBAGAME-X");
  expect(subtitle(bet({ t: undefined, l: undefined, s: undefined }))).toBe("");
  expect(title(bet({ l: undefined }))).toBe("Lakers at Suns");
  expect(subtitle(bet({ l: undefined }))).toBe("Yes");
});

test("a combo is named by its legs", () => {
  const legs = [{ m: "a", e: "g", s: "yes" as const, t: "Lakers win", g: "Lakers at Suns" }, { m: "b", e: "h", s: "no" as const }];
  expect(title(bet({ combo: true, legs }))).toBe("Combo · 2 legs");
  expect(title(bet({ combo: true, legs: [legs[0]] }))).toBe("Combo · 1 leg");
  expect(title(bet({ combo: true, legs: [] }))).toBe("Combo");
  expect(title(bet({ combo: true, legs: undefined }))).toBe("Combo");
  expect(subtitle(bet({ combo: true, legs }))).toBe("Lakers win, No: b");
  expect(subtitle(bet({ combo: true, legs: [...legs, { m: "c", e: "i", s: "yes" }] }))).toBe("Lakers win, No: b +1 more");
  expect(subtitle(bet({ combo: true, legs, s: "no" }))).toBe("Bet against it · Lakers win, No: b");
  expect(subtitle(bet({ combo: true, legs: undefined }))).toBe("");
  expect(legWords(legs[0])).toEqual({ side: "Yes", text: "Lakers win", game: "Lakers at Suns" });
  expect(legWords(legs[1])).toEqual({ side: "No", text: "b", game: null });
});

test("how many legs may miss is said, or said to be unknown", () => {
  expect(missWords(0)).toBe("Every leg must hit");
  expect(missWords(1)).toBe("Pays with 1 miss");
  expect(missWords(2)).toBe("Pays with up to 2 misses");
  expect(missWords(undefined)).toBe("Legs needed to win: unknown");
});

test("each result has its word", () => {
  expect((["open", "won", "lost", "sold", "settled"] as const).map(statusWord)).toEqual(["Open", "Won", "Lost", "Sold", "Settled"]);
});

test("where the bet came from", () => {
  expect(ticketWords(undefined)).toBeNull();
  expect(ticketWords({ id: 7, tier: "mid", d: "2026-12-27" })).toEqual({ text: "From the Mid ticket, Sun Dec 27", href: "/betting/parlays?day=2026-12-27" });
  expect(ticketWords({ tier: "target", d: "2026-12-27" })).toEqual({ text: "From a Bet $X ticket, Sun Dec 27", href: null });
});

test("a day reads as itself, whatever the server's zone", () => {
  expect(dayName("2026-12-27")).toBe("Sun Dec 27");
  expect(dayName("2027-01-01")).toBe("Fri Jan 1");
});

test("the connection, in one sentence each", () => {
  const now = "2026-12-28T20:00:00Z", at = "2026-12-28T19:57:00Z";
  expect(stateLine({ s: "not_connected" }, now)).toEqual({ text: "Kalshi isn't connected yet.", bad: false });
  expect(stateLine({ s: "not_connected", at }, now)).toEqual({ text: "Kalshi is no longer connected. What's below was read 3m ago.", bad: true });
  expect(stateLine({ s: "connected", at }, now)).toEqual({ text: "Kalshi, read 3m ago", bad: false });
  expect(stateLine({ s: "connected", at: now }, now).text).toBe("Kalshi, read just now");
  expect(stateLine({ s: "connected", at: "2026-12-28T17:00:00Z" }, now)).toEqual({ text: "Kalshi hasn't been read for 3h. What's below may be out of date.", bad: true });
  expect(stateLine({ s: "refused", at }, now)).toEqual({ text: "Kalshi refused the key. What's below was read 3m ago.", bad: true });
  expect(stateLine({ s: "refused" }, now)).toEqual({ text: "Kalshi refused the key. Nothing has been read yet.", bad: true });
  expect(stateLine({ s: "failed", at }, now)).toEqual({ text: "The last read of Kalshi failed. What's below was read 3m ago.", bad: true });
});

test("the reader's answer is taken as it is, and a broken one is refused", () => {
  const raw = {
    as_of: "2026-12-28T20:00:00Z", state: { s: "connected", at: "2026-12-28T19:57:00Z" },
    totals: { week: ZERO, month: ZERO, all: { ...ZERO, pl: 5.83, n: 1, won: 1 } },
    risk: 0, open: [], days: [{ d: "2026-12-27", pl: 5.83, bets: [bet()] }], checks: 0, uncounted: 0, more: false,
  };
  expect(parseMyBets(raw).days[0].bets[0].pl).toBe(5.83);
  expect(() => parseMyBets(null)).toThrow("my_bets_page");
  expect(() => parseMyBets({ ...raw, totals: { week: ZERO, month: ZERO } })).toThrow("my_bets_page");
  expect(() => parseMyBets({ ...raw, state: { s: "maybe" } })).toThrow("my_bets_page");
});
