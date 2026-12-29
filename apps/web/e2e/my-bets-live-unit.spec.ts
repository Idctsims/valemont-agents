import { expect, test } from "@playwright/test";

import { trackedPoints } from "../src/lib/betting/bet-worth-points";
import {
  alertWords, asAlertStep, fate, holdWords, lastPlay, livePage, lostToday, parseNight, pct, playWords, pricedAt, withNow, type BetNow, type Night, type Play,
} from "../src/lib/betting/live-bets";
import { parseBetDetail, standing, type BetDetail, type BetLeg, type MyBet } from "../src/lib/betting/my-bets";

// What the open bets are worth right now, arranged and put in words. The worker
// does the arithmetic. No page, no server. Every bet here is made up.

const NOW = 1_800_000_000;
const leg = (m: string, o: Partial<BetLeg> = {}): BetLeg => ({ m, side: "yes", label: `Sam ${m}: 25+ points`, g: 1, start: NOW - 3600, ...o });
const GAMES = { 1: { lg: "nba", st: "live" } };
const bet = (k: string, legs: BetLeg[], b: Partial<MyBet> = {}): BetDetail => parseBetDetail({
  bet: { k, st: "open", s: "yes", n: 20, fees: 0, staked: 1, back: 0, risk: 1, win: 20, combo: true, miss: 0, ...b }, legs, games: GAMES })!;
const at = (o: Partial<BetNow> = {}): BetNow => ({ at: NOW - 30, l: {}, ...o });
const night = (bets: Record<string, BetNow>, plays: Play[] = []): Night => ({ bets, night: plays });
const play = (o: Partial<Play> = {}): Play => ({ id: 1, at: NOW - 60, m: "KXNBAPTS-G-A-25", s: "yes", k: "up", was: 0.5, p: 0.84, d: 1.2, t: "Sam Carter: 25+ points", ...o });
const LATER = { start: NOW + 7200 };

test("a chance is only certain when it is", () => {
  expect([0, 0.004, 0.043, 0.05, 0.28, 0.845, 0.994, 1].map(pct)).toEqual(["0%", "<1%", "4.3%", "5%", "28%", "85%", ">99%", "100%"]);
  expect(pct(0.0996)).toBe("10%");
});

test("an answer in another shape is refused", () => {
  expect(() => parseNight(null)).toThrow();
  expect(() => parseNight({ bets: [], night: [] })).toThrow();
  expect(() => parseNight({ bets: { A: { w: 1 } }, night: [] })).toThrow();
  expect(parseNight({ as_of: "x", bets: { A: at() }, night: [] })).toEqual({ bets: { A: at() }, night: [] });
});

test("a leg Kalshi has called takes its result before our record has it, and never overrides it", () => {
  const d = bet("K", [leg("A"), leg("B"), leg("C"), leg("D", { res: 0 })]);
  const got = withNow(d, at({ l: { "A:yes": 1, "B:yes": 0, "C:yes": 0.995, "D:yes": 1 } }));
  expect(got.legs.map((l) => l.res)).toEqual([1, 0, undefined, 0]);
});

test("won, out, or still on", () => {
  const f = (d: BetDetail, n?: BetNow) => fate(d.bet, standing(d, {}, NOW), n);
  expect(f(bet("K", [leg("A", { res: 1 }), leg("B", { res: 1 })]))).toBe("won");
  expect(f(bet("K", [leg("A", { res: 1 }), leg("B")]))).toBe("on");
  expect(f(bet("K", [leg("A", { res: 0 }), leg("B")]))).toBe("out");
  expect(f(bet("K", [leg("A", { res: 0 }), leg("B")], { miss: 1 }))).toBe("on");
  expect(f(bet("K", [leg("A", { res: 0 }), leg("B")], { miss: undefined }))).toBe("on");
  expect(f(bet("K", [leg("A", { res: 0 }), leg("B")], { s: "no" }))).toBe("on");
  expect(f(bet("K", [leg("A", { res: 0.5 }), leg("B", { res: 1 })]))).toBe("on");
  expect(f(bet("K", [leg("A")]), at({ c: 0, w: 0 }))).toBe("out");
  expect(f(bet("K", [leg("A")]), at({ c: 1, w: 20 }))).toBe("won");
  expect(f(bet("K", []))).toBe("on");
});

test("the page: the most worth first, the lost apart, and only what is priced is added up", () => {
  const open = [bet("LOW", [leg("A"), leg("B")]), bet("HIGH", [leg("A"), leg("C", LATER)], { risk: 2 }), bet("GONE", [leg("A", { res: 0 }), leg("B")]),
    bet("BLANK", [leg("B")]), bet("WON", [leg("A", { res: 1 })], { win: 5 })];
  const p = livePage(open, night({
    LOW: at({ c: 0.1, w: 2, l: { "A:yes": 0.8, "B:yes": 0.2 } }), HIGH: at({ c: 0.5, w: 10, l: { "A:yes": 0.8 } }), GONE: at({ c: 0.2, w: 4 }), BLANK: at(),
  }), {}, NOW);
  expect(p.playing).toBe(true);
  expect(p.bets.map((x) => x.d.bet.k)).toEqual(["HIGH", "WON", "LOW", "BLANK"]);
  expect(p.out.map((x) => x.d.bet.k)).toEqual(["GONE"]);
  expect([p.worth, p.staked, p.unpriced]).toEqual([17, 4, 1]);
  expect(p.bets[2].s.playing.map(([l]) => l.m)).toEqual(["B", "A"]);
  expect(p.ride.map((r) => [r.leg.m, r.v, r.n])).toEqual([["A", 12, 2], ["B", 2, 2]]);
  expect(p.stale).toBeUndefined();
});

test("a bet against a combo rides on nothing: its legs hitting is bad news", () => {
  expect(livePage([bet("K", [leg("A")], { s: "no" })], night({ K: at({ c: 0.6, w: 12 }) }), {}, NOW).ride).toEqual([]);
});

test("not on while nothing is playing; old prices say so; no prices at all still show the bets", () => {
  const d = bet("K", [leg("A", LATER)]);
  const p = livePage([d], night({ K: at({ c: 0.5, w: 10, at: NOW - 13 * 60 }) }), {}, NOW);
  expect([p.playing, p.stale]).toEqual([false, NOW - 13 * 60]);
  const none = livePage([d], null, {}, NOW);
  expect([none.bets.length, none.unpriced, none.stale]).toEqual([1, 1, undefined]);
});

test("a play in words", () => {
  const w = (o: Partial<Play>) => { const x = playWords(play(o), []); return [x.text, x.detail]; };
  expect(w({})).toEqual(["Sam Carter up to 84%", "25+ points"]);
  expect(w({ k: "down", p: 0.31 })[0]).toBe("Sam Carter down to 31%");
  expect(w({ k: "in", p: 1 })[0]).toBe("Sam Carter is in");
  expect(w({ k: "out", p: 0 })[0]).toBe("Sam Carter is out");
  expect(w({ k: "out", p: 0, m: "KXNBAGAME-G-BOS", t: "Boston" })[0]).toBe("Boston wins: out");
  const d = bet("K", [leg("KXNBAPTS-G-A-25", { label: "Sam Carter: 25+ points", res: 1, final: "31" })]);
  expect(playWords(play({ k: "in", p: 1 }), [{ d, leg: d.legs[0] }]).detail).toBe("25+ points");
});

test("only a recent play leads the page", () => {
  expect(lastPlay(night({}, [play()]), NOW)?.id).toBe(1);
  expect(lastPlay(night({}, [play({ at: NOW - 31 * 60 })]), NOW)).toBeNull();
  expect(lastPlay(night({}), NOW)).toBeNull();
  expect(lastPlay(null, NOW)).toBeNull();
});

test("cash out or hold", () => {
  const b = bet("K", []).bet;
  expect(holdWords(b, at({ c: 0.2, w: 4, x: 3.5 }))).toBe("Selling now gives up $0.50 of what it's worth, and locks in $2.50 profit.");
  expect(holdWords(b, at({ c: 0.04, w: 0.8, x: 0.6 }))).toBe("Selling now gives up $0.20 of what it's worth, and locks in $0.40 loss.");
  expect(holdWords(b, at({ c: 0.05, w: 0.9, x: 1 }))).toBe("Kalshi's price is $0.10 more than what it's worth. Selling now breaks even.");
  expect(holdWords(b, at({ c: 0.1, w: 2, x: 2 }))).toBe("Kalshi's price is what it's worth. Selling now locks in $1.00 profit.");
  expect(holdWords(b, at({ c: 0.1, w: 2 }))).toContain("Nobody has posted a price");
  expect(holdWords(b, at({ x: 2 }))).toBeNull();
});

test("today's finished losses, and when the prices were read", () => {
  const day = { d: "2026-12-28", pl: -3, lost_n: 3, lost_pl: -3, bets: [] };
  expect(lostToday({ today: "2026-12-28", days: [day] })).toEqual({ n: 3, pl: -3 });
  expect(lostToday({ today: "2026-12-29", days: [day] })).toBeNull();
  const t = Date.parse("2026-12-29T03:02:00Z") / 1000;
  expect(pricedAt(t, t + 900)).toBe("9:02 PM");
  expect(pricedAt(t, t + 86_400)).toBe("Mon, Dec 28, 9:02 PM");
});

test("the worker's own line, from what was paid to what came back", () => {
  const o = new Date((NOW - 6000) * 1000).toISOString();
  const open = bet("K", [], { o, px: 0.05 }).bet;
  const raw = [[NOW - 5000, 1], [NOW - 3000, 6], [NOW - 1000, 4]];
  expect(trackedPoints(open, raw, NOW)).toEqual([{ t: NOW - 6000, v: 1 }, { t: NOW - 5000, v: 1 }, { t: NOW - 3000, v: 6 }, { t: NOW - 1000, v: 4 }, { t: NOW, v: 4 }]);
  const done = { ...open, st: "sold" as const, c: new Date((NOW - 500) * 1000).toISOString(), back: 3.5 };
  expect(trackedPoints(done, raw, NOW)!.at(-1)).toEqual({ t: NOW - 500, v: 3.5 });
  expect(trackedPoints(open, raw.slice(1), NOW)).toBeNull();
  expect(trackedPoints({ ...open, o: new Date((NOW - 90_000) * 1000).toISOString() }, raw, NOW)).toBeNull();
  expect(trackedPoints(open, null, NOW)).toBeNull();
  const many = Array.from({ length: 1500 }, (_, i) => [NOW - 5000 + i, i === 777 ? 9 : 1]);
  const kept = trackedPoints(open, many, NOW)!;
  expect(kept.length).toBeLessThan(250);
  expect(kept.some((p) => p.v === 9)).toBe(true);
});

test("the cash-out alerts' setting", () => {
  expect([0, 2, 3, 5, "3", 4, null, undefined].map(asAlertStep)).toEqual(["0", "2", "3", "5", "3", null, null, null]);
  expect(alertWords("0")).toBe("You won't get any.");
  expect(alertWords("3")).toContain("worth 3, 6 and 12 times what you put in");
});
