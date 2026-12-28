import { expect, test } from "@playwright/test";

import { worthPoints, worthReads } from "../src/lib/betting/bet-worth-points";
import {
  asLimit, asShow, betSentence, betTitle, byCloseness, cashVerdict, cleanTitle, curvePoints, dayName, doneLine, finalCount, kalshiTickers,
  legLine, missWords, money, openNote, parseBetDetail, parseMyBets, price, readLeg, shortDay, signedMoney, standing, stateLine, subject, ticketWords,
  type BetDetail, type BetLeg, type DoneBet, type MyBet,
} from "../src/lib/betting/my-bets";
import type { ParlayGame } from "../src/lib/betting/parlays";

// My Bets' pure logic: real money in words. The database does the arithmetic.
// No page, no server. Every bet here is made up.

const bet = (o: Partial<MyBet> = {}): MyBet => ({
  k: "KXMVEX-S1-A", st: "lost", g: "lost", s: "yes", n: 10, px: 0.1, fees: 0.06, staked: 1.06, back: 0, pl: -1.06, combo: true, miss: 0, ...o,
});
const done = (o: Partial<DoneBet> = {}): DoneBet => ({ k: "K", g: "won", st: "won", s: "yes", staked: 1, back: 14.9, pl: 13.9, combo: true, n: 5, hit: 5, missed: 0, ...o });
const leg = (label: string, o: Partial<BetLeg> = {}): BetLeg => ({ m: "KXNBAAST-26DEC26DETCHI-X-6", side: "yes", label, ...o });
const GAME: ParlayGame = { lg: "nba", st: "final", sc: { home: 104, away: 118 }, home: { loc: "Chicago", nick: "Bulls", abbr: "CHI" }, away: { loc: "Detroit", nick: "Pistons", abbr: "DET" } };
const detail = (legs: BetLeg[], b: Partial<MyBet> = {}, games = {}): BetDetail => parseBetDetail({ bet: bet(b), legs, games })!;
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

test("a bet on one market says its side, or its ticker when Kalshi gave no words", () => {
  expect(subject({ k: "K", s: "yes", t: "Lakers at Suns", l: "Lakers" })).toBe("Yes: Lakers");
  expect(subject({ k: "K", s: "no", t: "Lakers at Suns" })).toBe("No: Lakers at Suns");
  expect(subject({ k: "K" })).toBe("K");
});

test("how many legs must hit is said, or said to be unknown", () => {
  expect([0, 1, 2, undefined].map(missWords)).toEqual(["Every leg", "All but 1 leg", "All but 2 legs", "Unknown"]);
});

test("Kalshi's wordings reach the phrasebook", () => {
  expect(cleanTitle("Will over 1.5 goals be scored?")).toBe("Over 1.5 goals");
  expect(cleanTitle("Tie is the result")).toBe("Tie wins");
  expect(cleanTitle("Full Game: Over 193.5 points scored")).toBe("Over 193.5 points");
  expect(cleanTitle("Minnesota over 97.5 points scored")).toBe("Minnesota over 97.5 points");
  expect(cleanTitle("Sam Carter: 4+ assists (Protected)")).toBe("Sam Carter: 4+ assists");
  expect(cleanTitle("Will Rivertown score over 2.5 runs?")).toBe("Rivertown over 2.5 runs");
  expect(cleanTitle("Sam Carter Jr.: Double Double")).toBe("Sam Carter Jr. double-double");
  expect(cleanTitle("Harbor wins by more than 1.5 goals?")).toBe("Harbor wins by more than 1.5 goals");
  expect(cleanTitle("1st Quarter: Over 41.5 points scored")).toBe("1st Quarter: Over 41.5 points");
  expect(cleanTitle("Lakers", "KXNBAGAME")).toBe("Lakers wins");
  expect(cleanTitle("Lakers wins", "KXNBAGAME")).toBe("Lakers wins");
  expect(cleanTitle("Lakers", "KXNBAMVP")).toBe("Lakers");
  expect(cleanTitle("Minnesota wins the 1st half by over 9.5 points")).toBe("Minnesota wins the 1st half by over 9.5 points");
});

test("only a full-game market's score may be counted live", () => {
  const read = (m: string, label: string) => readLeg(leg(label, { m }), GAME);
  expect(read("KXNBATOTAL-26DEC26DETCHI-193", "Over 193.5 points scored")).toMatchObject({ kind: "game_line", stat: "total", line: 193.5, inferred: undefined });
  expect(read("KXNBA1HTOTAL-26DEC26DETCHI-99", "Over 99.5 points scored").inferred).toBe(true);
  expect(read("KXNBASPREAD-26DEC26DETCHI-DET4", "Detroit wins by over 4.5 points")).toMatchObject({ sd: "away", stat: "spread", inferred: undefined });
});

test("the figure a prop ended on", () => {
  expect(["6", "10 receiving yards", "Bobby Witt Jr.: 0 stolen bases", "106-115", "Cancelled", "At least 1 touchdown", "Indiana", undefined].map(finalCount))
    .toEqual([6, 10, 0, undefined, undefined, undefined, undefined, undefined]);
});

test("a leg in words, with how it ended", () => {
  const read = (label: string, o: Partial<BetLeg> = {}) => legLine(readLeg(leg(label, o), GAME), GAME);
  expect(read("Sam Carter: 6+ assists", { res: 1, final: "9" })).toEqual({ title: "Sam Carter", detail: "6+ assists, finished with 9" });
  expect(read("Sam Carter: 6+ assists", { res: 0, final: "4" })).toEqual({ title: "Sam Carter", detail: "6+ assists, finished with 4", short: 2 });
  expect(read("Sam Carter: 6+ assists", { side: "no", res: 0, final: "9" })).toEqual({ title: "Sam Carter", detail: "5 or fewer assists, finished with 9" });
  expect(read("Sam Carter: 1+ steals", { side: "no" }).detail).toBe("No steals, Detroit at Chicago");
  expect(read("Sam Carter: 6+ assists", { res: 0.5 }).detail).toContain("settled at a fair price");
  expect(read("Sam Carter: Triple Double", { res: 0, final: "0" })).toEqual({ title: "Sam Carter", detail: "Triple-double" });
  const win = { m: "KXNBAGAME-26DEC26DETCHI-DET" };
  expect(read("Detroit wins", { ...win, res: 1 })).toEqual({ title: "Detroit wins", detail: "Won 118 to 104" });
  expect(read("Chicago wins", { ...win, res: 0 })).toEqual({ title: "Chicago wins", detail: "Lost 104 to 118" });
  expect(read("Over 193.5 points scored", { m: "KXNBATOTAL-26DEC26DETCHI-193", res: 1 })).toEqual({ title: "Over 193.5 pts", detail: "Detroit at Chicago, 118 to 104" });
  expect(legLine(readLeg(leg("Over 1.5 goals", { m: "KXEPLTOTAL-X-2", gt: "A vs B", res: 1, final: "2-1" })))).toEqual({ title: "Over 1.5 goals", detail: "A vs B, 2-1" });
});

test("a finished bet's title and sentence", () => {
  expect(betTitle(bet())).toBe("Lost $1.06");
  expect(betTitle(bet({ st: "won", g: "won", pl: 13.9 }))).toBe("Won $13.90");
  expect(betTitle(bet({ st: "sold", g: "cash", pl: -0.4 }))).toBe("Cashed out −$0.40");
  expect(betTitle(bet({ st: "settled", pl: 0 }))).toBe("Broke even");
  expect(betTitle(bet({ st: "won", g: "won", pl: undefined }))).toBe("Not counted");
  expect(betTitle(bet({ st: "open", g: undefined, risk: 1, win: 24.1 }))).toBe("$1.00 to win $24.10");
  const giddey = (res: number, final: string) => leg("Sam Carter: 6+ assists", { res, final });
  const det = leg("Detroit wins", { m: "KXNBAGAME-26DEC26DETCHI-DET", res: 1 });
  expect(betSentence(detail([giddey(0, "4"), det]))).toBe("1 of 2 legs hit. Sam Carter was the only leg that missed, 2 short.");
  expect(betSentence(detail([giddey(1, "7"), { ...det, res: 0 }]))).toBe("1 of 2 legs hit. “Detroit wins” was the only leg that missed.");
  expect(betSentence(detail([giddey(0, "4"), { ...det, res: 0 }]))).toBe("0 of 2 legs hit. 2 missed.");
  const won = { st: "won", g: "won", pl: 8.94, back: 10 } as const;
  expect(betSentence(detail([giddey(1, "7"), det], won))).toBe("All 2 legs hit. $1.06 became $10.00.");
  expect(betSentence(detail([giddey(0, "4"), det], { ...won, miss: 1 }))).toBe("1 of 2 legs hit. $1.06 became $10.00.");
  expect(betSentence(detail([leg("x"), det]))).toBe("2 legs.");
  expect(betSentence(detail([giddey(1, "7"), det], { s: "no" }))).toBe("A bet against this combo.");
  expect(betSentence(detail([], { combo: undefined, l: "Lakers" }))).toBe("Yes: Lakers.");
});

test("a cash-out says what holding would have done, only when that is known", () => {
  const cash = { st: "sold", g: "cash", back: 5.6, pl: 4.54 } as const;
  const L = (...res: (number | undefined)[]) => res.map((r, i) => leg("x", { m: `M${i}`, res: r }));
  expect(cashVerdict(detail(L(1, 0), cash))).toBe("Held to the end, this bet would have lost. Cashing out kept $5.60.");
  expect(cashVerdict(detail(L(undefined, 0), cash))).toContain("would have lost");
  expect(cashVerdict(detail(L(1, 1), cash))).toBe("Held to the end, this bet would have paid $10.00. You took $5.60.");
  expect(cashVerdict(detail(L(1, 0), { ...cash, miss: 1 }))).toContain("would have paid");
  for (const d of [detail(L(1, undefined), cash), detail(L(1, 0.5), cash), detail(L(1, 0), { ...cash, s: "no" }), detail(L(1, 0)), detail([], cash)]) {
    expect(cashVerdict(d)).toBeNull();
  }
});

test("the line under a win", () => {
  expect(doneLine(done())).toBe("$1.00 became $14.90. All 5 legs hit");
  expect(doneLine(done({ hit: 4, missed: 1 }))).toBe("$1.00 became $14.90. 4 of 5 legs hit");
  expect(doneLine(done({ hit: 3 }))).toBe("$1.00 became $14.90. 5 legs");
  expect(doneLine(done({ combo: undefined, n: undefined, l: "Lakers" }))).toBe("$1.00 became $14.90. Yes: Lakers");
});

test("an open bet's legs, by where they stand", () => {
  const now = 1_000_000;
  const d = detail([leg("A: 25+ points", { m: "a", g: 1, start: now - 60 }), leg("B: 8+ rebounds", { m: "b", g: 2, start: now + 7200 }),
    leg("C: 5+ assists", { m: "c", g: 3, start: now + 3600 }), leg("D: 5+ assists", { m: "d", res: 1 }), leg("E: 5+ assists", { m: "e", res: 0 })], { st: "open" });
  const live = { 1: { state: "in" as const, detail: "4:12 - 3rd", players: { a: { stats: { ":PTS": "19" } } } } };
  const s = standing(d, live, now);
  expect(s.playing.map(([l, x]) => [l.m, x.now, x.target])).toEqual([["a", 19, 25]]);
  expect(s.later.map(([l]) => l.m)).toEqual(["c", "b"]);
  expect(openNote(s, () => "7:15 PM")).toBe("1 of 5 legs in, 1 missed, 1 playing now");
  expect(openNote({ ...s, playing: [] }, () => "7:15 PM")).toBe("1 of 4 legs in, 1 missed, next game 7:15 PM");
  expect(openNote({ playing: [], later: s.later, over: [] }, () => "7:15 PM")).toBe("2 legs, first game 7:15 PM");
});

test("the profit line has every day, and only the period's", () => {
  const curve = [{ d: "2026-11-01", pl: -1 }, { d: "2026-12-26", pl: 9, up: 10 }, { d: "2026-12-28", pl: -2.5 }];
  const week = curvePoints(curve, "2026-12-28", "week");
  expect(week.map((p) => p.v)).toEqual([0, 0, 0, 0, 9, 9, 6.5]);
  expect([week[0].d, week[4].up, week[5].up]).toEqual(["2026-12-22", 10, undefined]);
  expect(curvePoints(curve, "2026-12-28", "month")).toHaveLength(30);
  const all = curvePoints(curve, "2026-12-28", "all");
  expect([all[0].d, all.length, all.at(-1)!.v]).toEqual(["2026-11-01", 58, 5.5]);
  expect(curvePoints([], "2026-12-28", "all")).toEqual([{ d: "2026-12-28", pl: 0, v: 0 }]);
});

test("lost bets read closest first", () => {
  const xs = [done({ k: "far", missed: 4 }), done({ k: "unknown", missed: undefined, n: undefined }), done({ k: "long", missed: 1, n: 12 }), done({ k: "short", missed: 1, n: 3 })];
  expect(byCloseness(xs).map((x) => x.k)).toEqual(["long", "short", "far", "unknown"]);
});

test("the address keeps only a filter and a count it knows", () => {
  expect(["won", "x", undefined].map(asShow)).toEqual(["won", "all", "all"]);
  expect(["180", "5", "1e9", "x", undefined].map(asLimit)).toEqual([180, 60, 5000, 60, 60]);
  expect(kalshiTickers("KXMVEX-S1-A")).toEqual({ event: "KXMVEX-S1", market: "KXMVEX-S1-A" });
  expect(kalshiTickers("PLAIN").event).toBe("PLAIN");
});

test("what a bet was worth, only with enough trading to say", () => {
  const T = Date.parse("2026-12-28T00:00:00Z") / 1000;
  const b = bet({ o: "2026-12-28T00:00:00Z", c: "2026-12-28T05:00:00Z" });
  const candle = (i: number, p: string | null) => ({ end_period_ts: T + i * 600, price: { close_dollars: p } });
  const cs = Array.from({ length: 10 }, (_, i) => candle(i + 1, (0.1 + i / 100).toFixed(4)));
  const pts = worthPoints(b, [...cs, candle(11, null), candle(500, "0.9")], T)!;
  expect(pts).toHaveLength(12);
  expect([pts[0], pts.at(-1)]).toEqual([{ t: T, v: 1 }, { t: T + 18_000, v: 0 }]);
  expect(Math.max(...pts.map((p) => p.v))).toBeCloseTo(1.9);
  expect(worthPoints({ ...b, s: "no" }, cs, T)![1].v).toBeCloseTo(9);
  expect(worthPoints(b, cs.slice(0, 7), T)).toBeNull();
  expect(worthPoints(b, cs.map((c) => ({ ...c, price: { close: c.price.close_dollars } })), T)).toHaveLength(12);     // the archive's shape
  expect(worthReads(b, T)!.paths).toEqual([
    `/series/KXMVEX/markets/KXMVEX-S1-A/candlesticks?start_ts=${T}&end_ts=${T + 18_000}&period_interval=1`,
    `/historical/markets/KXMVEX-S1-A/candlesticks?start_ts=${T}&end_ts=${T + 18_000}&period_interval=1`]);
  expect(worthReads({ ...b, st: "open", c: undefined }, T + 5 * 86_400)!.paths[0]).toContain("period_interval=60");
  expect(worthReads(bet(), T)).toBeNull();
});

test("where the bet came from", () => {
  expect(ticketWords(undefined)).toBeNull();
  expect(ticketWords({ id: 7, tier: "mid", d: "2026-12-27" })).toEqual({ text: "From the Mid ticket, Sun, Dec 27", href: "/betting/parlays?day=2026-12-27" });
  expect(ticketWords({ tier: "target", d: "2026-12-27" })).toEqual({ text: "From a Bet $X ticket, Sun, Dec 27", href: null });
});

test("a day reads as itself, whatever the server's zone", () => {
  expect(shortDay("2026-11-30")).toBe("Nov 30");
  expect(dayName("2026-12-27")).toBe("Sun, Dec 27");
  expect(dayName("2027-01-01")).toBe("Fri, Jan 1");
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
    as_of: "2026-12-28T20:00:00Z", today: "2026-12-28", state: { s: "connected", at: "2026-12-28T19:57:00Z" },
    totals: { week: ZERO, month: ZERO, all: { ...ZERO, pl: 5.83, n: 1, won: 1 } }, curve: [], facts: { near: 0, near_of: 0, cash_n: 0, cash_pl: 0, fees: 0 },
    counts: { all: 1, won: 1, cash: 0, lost: 0 }, risk: 0, open: [{ bet: bet({ st: "open" }), legs: [leg("Lakers", { m: "KXNBAGAME-X-LAL" })], games: {} }],
    days: [{ d: "2026-12-27", pl: 5.83, lost_n: 0, lost_pl: 0, bets: [done()] }], checks: 0, uncounted: 0, more: false,
  };
  const p = parseMyBets(raw);
  expect(p.days[0].bets[0].pl).toBe(13.9);
  expect(p.open[0].legs[0]).toMatchObject({ kind: "game_line", who: "Lakers", stat: "winner" });
  for (const bad of [null, { ...raw, totals: { week: ZERO, month: ZERO } }, { ...raw, state: { s: "maybe" } }, { ...raw, curve: undefined }]) {
    expect(() => parseMyBets(bad)).toThrow("my_bets_home");
  }
  expect(parseBetDetail(null)).toBeNull();
  expect(() => parseBetDetail({ bet: {}, legs: [] })).toThrow("my_bet_detail");
});
