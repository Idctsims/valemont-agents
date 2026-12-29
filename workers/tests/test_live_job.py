"""The bets_live job (every minute, db/112) on made-up bets: stubbed ledger, no network."""

from __future__ import annotations

import unittest
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest import mock

from core import ledger, push
from venues.kalshi import live_job as lj
from venues.kalshi.client import KalshiError

from tests.test_correlation import win

NOW = datetime(2026, 11, 15, 20, 0, tzinfo=UTC)
A, B = "KXNFLGAME-G1-KC", "KXNFLGAME-G2-BUF"


def mkt(t: str, mid: float | None, **extra: Any) -> dict:
    p = {} if mid is None else {"yes_bid_dollars": f"{mid - .01:.4f}", "yes_ask_dollars": f"{mid + .01:.4f}"}
    return {"ticker": t, "status": "active", "result": "", **p, **extra}


def over(t: str, result: str, status: str = "determined") -> dict:
    return mkt(t, None, status=status, result=result)


class Public:
    """Kalshi's /markets. It leaves out what it doesn't know, as Kalshi does."""

    def __init__(self) -> None:
        self.m: dict[str, dict] = {}
        self.asked: list[list[str]] = []
        self.fail: Exception | None = None

    def get(self, path: str, **q: Any) -> Any:
        if self.fail:
            raise self.fail
        self.asked.append(q["tickers"].split(","))
        return {"markets": [self.m[t] for t in self.asked[-1] if t in self.m]}


def combo(ticker: str = "COMBO", side: str = "yes", n: float = 100, legs: tuple[str, ...] = (A, B), misses: int | None = 0, put_in: float = 10):
    return (ticker, side, n, [{"m": t, "e": t.rsplit("-", 1)[0], "s": "yes"} for t in legs], misses, put_in, n)


class LiveCase(unittest.TestCase):
    def setUp(self) -> None:
        self.version, self.open, self.last = "1", [combo()], []
        self.saved: list[tuple[list, list, list]] = []
        self.starts = NOW - timedelta(hours=1)
        self.board = [win("KC", .5, game="G1"), win("BUF", .5, game="G2")]
        self.loads = 0
        self.kalshi, self.state = Public(), lj.State()
        self.price(.5, .5)

        def opened() -> list:
            self.loads += 1
            return self.open

        from dataclasses import replace
        self.alerts: list[dict] = []
        self.pushed: list = []
        self.first = 0

        def pushes(m: object) -> list:
            self.pushed.append(m)
            return [SimpleNamespace(notification_id=len(self.pushed), status="sent")]

        for target, name, fn in ((push, "send", pushes), (ledger, "bet_alert_save", lambda r, **_: self.alerts.extend(r)),
                                 (ledger, "bet_alert_legs", lambda t, **_: {}),
                                 (ledger, "bet_alert_state", lambda t, **_: ledger.BetAlertState(self.first, 0, {})),
                                 (ledger, "my_bets_live_version", lambda **_: self.version), (ledger, "my_bets_live_open", opened),
                                 (ledger, "my_bets_live_last", lambda **_: self.last), (ledger, "combo_legs", lambda t, **_: list(t)),
                                 (ledger, "my_bets_live_save", lambda *a, **_: self.saved.append(a)),
                                 (lj, "leg_rows", lambda ts: {r.market_ticker: replace(r, starts_at=self.starts) for r in self.board
                                                              if r.market_ticker in ts})):
            p = mock.patch.object(target, name, fn)
            p.start()
            self.addCleanup(p.stop)

    def price(self, a: float | None, b: float | None, bid: float | None = None) -> None:
        self.kalshi.m = {A: mkt(A, a), B: mkt(B, b), "COMBO": {
            "ticker": "COMBO", "status": "active", "yes_bid_dollars": str(bid or 0), "yes_bid_size_fp": "500"}}

    def run_job(self, minutes: float = 0) -> str:
        return lj.live_job(client=self.kalshi, now=NOW + timedelta(minutes=minutes), state=self.state)


class Worth(LiveCase):
    def test_chance_worth_and_no_offer(self) -> None:
        note = self.run_job()
        (row,), points, moments = self.saved[0]
        self.assertAlmostEqual(row["chance"], .25)
        self.assertAlmostEqual(row["worth"], 25.0)
        self.assertIsNone(row["pays"])
        self.assertEqual(row["legs"], {f"{A}:yes": .5, f"{B}:yes": .5})
        self.assertEqual((len(points), moments), (1, []))
        self.assertEqual(note, "open=1, legs=2 (0 over), no price=0, offers=0, points=1, plays=0, alerts=0")

    def test_the_offer(self) -> None:
        self.price(.5, .5, bid=.20)
        self.run_job()
        self.assertAlmostEqual(self.saved[0][0][0]["pays"], 100 * (.20 - .07 * .2 * .8))

    def test_no_on_a_combo_wins_when_any_leg_misses(self) -> None:
        self.open = [combo(side="no")]
        self.run_job()
        self.assertAlmostEqual(self.saved[0][0][0]["chance"], .75)

    def test_one_market_on_the_no_side(self) -> None:
        self.open = [(A, "no", 10, [{"m": A, "e": "KXNFLGAME-G1", "s": "no"}], None, 5, 10)]
        self.price(.3, .5)
        self.run_job()
        self.assertAlmostEqual(self.saved[0][0][0]["chance"], .7)
        self.assertAlmostEqual(self.saved[0][0][0]["worth"], 7.0)

    def test_a_bet_that_allows_a_miss_is_not_priced(self) -> None:
        self.open = [combo(misses=1)]
        self.assertIn("no price=1", self.run_job())
        self.assertIsNone(self.saved[0][0][0]["worth"])
        self.assertEqual(self.saved[0][1], [])

    def test_a_leg_never_priced_leaves_the_bet_unpriced(self) -> None:
        self.price(.5, None)
        self.run_job()
        (row,), points, _ = self.saved[0]
        self.assertEqual((row["chance"], row["worth"], row["legs"], points), (None, None, {f"{A}:yes": .5}, []))

    def test_a_price_that_goes_missing_keeps_the_last_one(self) -> None:
        self.run_job()
        self.price(.6, None)
        self.run_job(1)
        self.assertAlmostEqual(self.saved[1][0][0]["chance"], .30)

    def test_a_lost_bet_is_worth_nothing(self) -> None:
        self.run_job()
        self.kalshi.m[A] = over(A, "no")
        self.run_job(1)
        self.assertEqual((self.saved[1][0][0]["chance"], self.saved[1][0][0]["worth"]), (0.0, 0.0))

    def test_kalshi_failing_saves_nothing_and_raises(self) -> None:
        self.kalshi.fail = KalshiError("down")
        with self.assertRaises(KalshiError):
            self.run_job()
        self.assertEqual(self.saved, [])
        self.kalshi.fail = None
        self.run_job(1)
        self.assertEqual(len(self.saved), 1)


class Cadence(LiveCase):
    def test_no_open_bets_asks_nothing(self) -> None:
        self.open = []
        self.assertEqual(self.run_job(), "idle: no open bets")
        self.assertEqual((self.kalshi.asked, self.saved), ([], []))

    def test_every_five_minutes_before_the_games(self) -> None:
        self.starts = NOW + timedelta(hours=3)
        self.run_job()
        self.assertTrue(self.run_job(1).startswith("quiet"))
        self.assertTrue(self.run_job(4.9).startswith("quiet"))
        self.run_job(5)
        self.assertEqual(len(self.saved), 2)

    def test_every_minute_during_one(self) -> None:
        for i in range(3):
            self.run_job(i)
        self.assertEqual(len(self.saved), 3)

    def test_the_bets_are_read_again_only_when_they_change(self) -> None:
        self.run_job()
        self.run_job(1)
        self.assertEqual(self.loads, 1)
        self.version, self.open = "2", [combo(legs=(A,))]
        self.run_job(2)
        self.assertEqual(self.loads, 2)
        self.assertNotIn((B, "yes"), self.state.p)

    def test_a_new_bet_is_priced_at_once_before_the_games(self) -> None:
        self.starts = NOW + timedelta(hours=3)
        self.run_job()
        self.version, self.open = "2", [combo(), combo("COMBO2")]
        self.run_job(1)
        self.assertEqual(len(self.saved[1][0]), 2)

    def test_a_paid_leg_is_not_asked_again(self) -> None:
        self.run_job()
        self.kalshi.m[A] = over(A, "yes", "finalized")
        self.run_job(1)
        self.run_job(2)
        self.assertIn(A, self.kalshi.asked[1])
        self.assertNotIn(A, self.kalshi.asked[2])
        self.assertAlmostEqual(self.saved[2][0][0]["chance"], .5)

    def test_asked_a_hundred_at_a_time(self) -> None:
        self.open = [combo(legs=tuple(f"S-G{i}-X" for i in range(150)))]
        self.run_job()
        self.assertEqual([len(a) for a in self.kalshi.asked], [100, 51])

    def test_a_point_only_when_it_moves(self) -> None:
        self.run_job()
        self.run_job(1)
        self.price(.6, .5)
        self.run_job(2)
        self.price(.6, .5, bid=.2)                      # an offer appearing is a point too
        self.run_job(3)
        self.assertEqual([len(p) for _, p, _ in self.saved], [1, 0, 1, 1])


class Plays(LiveCase):
    def play(self, i: int = -1) -> dict:
        (m,) = self.saved[i][2]
        return m

    def test_a_big_move_up_says_what_it_was_worth(self) -> None:
        self.run_job()
        self.price(.75, .5)
        self.run_job(1)
        self.assertEqual(self.play(), {"leg": A, "side": "yes", "kind": "up", "was": .5, "chance": .75, "moved": 12.5})

    def test_small_steps_add_up_to_one_play(self) -> None:
        for i, a in enumerate((.50, .52, .54, .56)):
            self.price(a, .5)
            self.run_job(i)
        self.assertEqual([len(m) for *_, m in self.saved], [0, 0, 0, 1])
        self.assertEqual((self.play()["was"], self.play()["chance"]), (.5, .56))

    def test_a_leg_in_and_a_leg_out(self) -> None:
        self.run_job()
        self.kalshi.m[A] = over(A, "yes")
        self.run_job(1)
        self.assertEqual((self.play()["kind"], self.play()["moved"]), ("in", 25.0))
        self.kalshi.m[B] = over(B, "no")
        self.run_job(2)
        self.assertEqual((self.play()["kind"], self.play()["moved"]), ("out", -50.0))
        self.run_job(3)
        self.assertEqual(self.saved[3][2], [])

    def test_a_shared_leg_counts_every_bet_on_it(self) -> None:
        self.open = [combo(), combo("COMBO2")]
        self.kalshi.m["COMBO2"] = {**self.kalshi.m["COMBO"], "ticker": "COMBO2"}
        self.run_job()
        self.kalshi.m[A] = mkt(A, .75)
        self.run_job(1)
        self.assertEqual(self.play()["moved"], 25.0)

    def test_nothing_for_pennies_or_a_bet_already_lost(self) -> None:
        self.open = [combo(n=.5)]
        self.run_job()
        self.price(.7, .5)
        self.run_job(1)
        self.assertEqual(self.saved[1][2], [])
        self.kalshi.m[A] = over(A, "no")
        self.run_job(2)
        self.kalshi.m[B] = over(B, "yes")
        self.run_job(3)
        self.assertEqual(self.saved[3][2], [])

    def test_a_restart_carries_on_from_what_was_saved(self) -> None:
        self.last = [("COMBO", 25.0, None, {f"{A}:yes": .5, f"{B}:yes": .5})]
        self.price(.75, .5)
        self.run_job()
        self.assertEqual((self.play()["was"], self.play()["moved"]), (.5, 12.5))
        self.last, self.state = [("COMBO", 37.5, None, {f"{A}:yes": .75, f"{B}:yes": .5})], lj.State()
        self.run_job(1)
        self.assertEqual(self.saved[1][1:], ([], []))


class Alerting(LiveCase):
    """The job hands each priced bet to the alerts (tests/test_bet_alerts.py has their rules)."""

    def setUp(self) -> None:
        super().setUp()
        self.first = 3

    def test_after_two_pricings_and_after_the_save(self) -> None:
        self.price(.8, .5)                                      # 40 of 100, on 10 put in
        self.run_job()
        self.assertEqual(self.pushed, [])
        self.assertIn("alerts=1", self.run_job(1))
        self.assertEqual((self.alerts[0]["step"], self.alerts[0]["worth"], self.alerts[0]["staked"]), (3.0, 40.0, 10.0))
        self.run_job(2)
        self.assertEqual(len(self.pushed), 1)

    def test_not_before_the_games(self) -> None:
        self.price(.8, .5)
        self.starts = NOW + timedelta(hours=3)
        self.run_job()
        self.run_job(5)
        self.assertEqual((len(self.saved), self.pushed), (2, []))

    def test_a_game_that_just_ended_still_counts(self) -> None:
        from dataclasses import replace
        self.price(.5, .5)
        self.run_job()
        self.state.board[B] = replace(self.state.board[B], starts_at=NOW + timedelta(days=1))
        self.kalshi.m[A] = over(A, "yes")
        self.run_job(1)
        self.run_job(2)
        self.assertEqual(len(self.pushed), 1)

    def test_and_not_long_after(self) -> None:
        from dataclasses import replace
        self.run_job()
        self.state.board[B] = replace(self.state.board[B], starts_at=NOW + timedelta(days=1))
        self.kalshi.m[A] = over(A, "yes")
        self.first = 0
        self.run_job(1)
        self.first = 3
        for i in (20, 25, 30):
            self.run_job(i)
        self.assertEqual((len(self.saved), self.pushed), (5, []))

    def test_a_failure_leaves_the_prices_saved(self) -> None:
        self.price(.8, .5)
        self.run_job()
        with mock.patch.object(ledger, "bet_alert_state", side_effect=RuntimeError("down")), self.assertRaises(RuntimeError):
            self.run_job(1)
        self.assertEqual(len(self.saved), 2)
        self.assertEqual(self.state.priced_at, NOW + timedelta(minutes=1))


if __name__ == "__main__":
    unittest.main()
