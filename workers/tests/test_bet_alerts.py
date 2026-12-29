"""Cash-out alerts (db/113) on made-up bets: the rules, the words, what is sent. No database, no network."""

from __future__ import annotations

import unittest
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest import mock

from consensus import bet_alerts as ba
from core import ledger, push
from sports import boxscore

NOW = datetime(2026, 12, 29, 2, 41, tzinfo=UTC)        # 8:41 PM Chicago


def bet(worth: float, *, pays: float | None = None, staked: float = 1.0, wins: float = 24.1, on: bool = True,
        ticker: str = "B1", todo: tuple = (("M1", "yes"), ("M2", "yes"))) -> ba.Seen:
    return ba.Seen(ticker, staked, wins, worth / wins, worth, pays, on, todo)


class Rules(unittest.TestCase):
    def due(self, now: ba.Seen, before: ba.Seen | None = None, first: int = 3, stepped: float = 0, offered: float = 0):
        a = ba.due(now, before or now, first, stepped, offered)
        return a and (a.step, a.offer)

    def test_the_steps(self) -> None:
        self.assertIsNone(self.due(bet(2.99)))
        self.assertEqual(self.due(bet(3)), (3, None))
        self.assertIsNone(self.due(bet(5.9), stepped=3))
        self.assertEqual(self.due(bet(6), stepped=3), (6, None))
        self.assertEqual(self.due(bet(12), stepped=6), (12, None))
        self.assertIsNone(self.due(bet(23), stepped=12))
        self.assertEqual(self.due(bet(13)), (12, None))                  # past all three at once: one push

    def test_at_least_three_dollars(self) -> None:
        self.assertIsNone(self.due(bet(2.9, staked=.5)))
        self.assertEqual(self.due(bet(3, staked=.5)), (6, None))

    def test_the_setting(self) -> None:
        self.assertIsNone(self.due(bet(20, pays=19), first=0))
        self.assertEqual(self.due(bet(4), first=2), (4, None))
        self.assertIsNone(self.due(bet(4.9), first=5))
        self.assertIsNone(self.due(bet(5.5), first=2, stepped=5))         # turned down after 5x: 4x is old news

    def test_two_in_a_row(self) -> None:
        self.assertIsNone(ba.due(bet(9), None, 3, 0, 0))
        self.assertIsNone(self.due(bet(9), bet(2)))
        self.assertIsNone(self.due(bet(2), bet(9)))
        self.assertEqual(self.due(bet(9), bet(4)), (3, None))
        self.assertIsNone(self.due(bet(2.8, pays=2.7), bet(2.8)))

    def test_a_good_offer(self) -> None:
        self.assertEqual(self.due(bet(2.8, pays=2.38)), (None, 2.38))
        self.assertIsNone(self.due(bet(2.8, pays=2.37)))                  # under 85% of its worth
        self.assertIsNone(self.due(bet(2, pays=1.99)))                    # under twice what was put in
        self.assertIsNone(self.due(bet(2.8, pays=2.7), offered=2)) 
        self.assertEqual(self.due(bet(2.9, pays=2.9), offered=1.9), (None, 2.9))
        self.assertEqual(self.due(bet(6.73, pays=6.12), stepped=3), (6, 6.12))

    def test_only_during_a_game_and_never_once_decided(self) -> None:
        self.assertIsNone(self.due(bet(9, on=False)))
        self.assertIsNone(self.due(bet(24.1)))
        self.assertIsNone(self.due(bet(0)))


class Words(unittest.TestCase):
    def test_legs(self) -> None:
        for title, side, want in (
                ("Devin Booker: 25+ points", "yes", "Devin Booker 25+ points"), ("Devin Booker: 25+ points", "no", "Devin Booker under 25 points"),
                ("Minnesota wins", "yes", "Minnesota to win"), ("Minnesota wins", "no", "Minnesota not to win"),
                ("Arizona wins by over 10.5 points?", "yes", "Arizona to win by 11+"), ("Full Game: Over 184.5 points scored", "yes", "over 184.5 points"),
                ("Will over 0.5 goals be scored?", "no", "under 0.5 goals"), ("1st Quarter: Over 41.5 points scored", "yes", "1st Quarter: over 41.5 points"),
                ("Something else", "no", "No: Something else")):
            self.assertEqual(ba.leg_words(title, side), want)
        self.assertEqual(ba.leg_words("Devin Booker: 25+ points", "yes", lambda w, s: 19), "Devin Booker 25+ points (19 so far)")

    def test_the_approved_wording(self) -> None:
        m = ba.message(ba.Alert(bet(6.75), 6, None), "Needs: A.")
        self.assertEqual((m.title, m.body), ("Your $24.10 bet is 28% to win", "Worth about $6.75. You put in $1.00. No offer on Kalshi yet.\nNeeds: A."))
        self.assertEqual((m.kind, m.deep_link, m.tag), ("bet_cash_out", "/betting/mybets/B1", "bet-B1"))
        m = ba.message(ba.Alert(bet(6.75, pays=6.1), 6, 6.1))
        self.assertEqual((m.title, m.body), ("Kalshi will pay $6.10 now", "Your $24.10 bet is worth about $6.75. You put in $1.00."))
        self.assertIn("Kalshi's offer is $3.10.", ba.message(ba.Alert(bet(6.75, pays=3.1), 6, None)).body or "")
        self.assertIn("4.1% to win", ba.message(ba.Alert(bet(4.1, wins=100), 3, None)).title)

    def test_needs_names_two(self) -> None:
        legs = {"M1": ledger.AlertLeg("Devin Booker: 25+ points", "1", "basketball/nba", True), "M2": ledger.AlertLeg("Minnesota wins", None, None, False)}
        asked = []

        def box(path: str, i: str) -> dict:
            asked.append((path, i))
            return {"devin booker": {":PTS": "19"}}
        b = bet(6, todo=(("M1", "yes"), ("M2", "yes"), ("M3", "yes"), ("M4", "yes"), ("M5", "yes")))
        self.assertEqual(ba.needs(b, legs, box), "Needs: Devin Booker 25+ points (19 so far), Minnesota to win and 3 more.")
        self.assertEqual(asked, [("basketball/nba", "1")])
        self.assertEqual(ba.needs(b, {}, box), "")


class Box(unittest.TestCase):
    def test_counts(self) -> None:
        raw = {"boxscore": {"players": [{"statistics": [
            {"labels": ["PTS", "3PT", "REB", "AST"], "athletes": [{"athlete": {"displayName": "Egor Dëmin Jr."}, "stats": ["19", "2-3", "5", "4"]}]},
            {"name": "rushing", "labels": ["CAR", "YDS", "TD"], "athletes": [{"athlete": {"displayName": "A.J. Back"}, "stats": ["9", "41", "1"]}]},
            {"name": "forwards", "labels": ["G", "A"], "athletes": [{"athlete": {"displayName": "Ice Man"}, "stats": ["1", "2"]}]}]}]}}
        p = boxscore.players(raw)
        for who, stat, want in (("Egor Demin", "points", 19), ("Egor Demin", "threes", 2), ("Egor Demin", "combined points, rebounds, and assists", 28),
                                ("AJ Back", "rushing yards", 41), ("AJ Back", "touchdowns", 1), ("AJ Back", "receiving yards", None),
                                ("Ice Man", "points", 3), ("Ice Man", "assists", 2), ("Egor Demin", "first basket", None), ("Nobody", "points", None)):
            self.assertEqual(boxscore.so_far(p, who, stat), want, (who, stat))
        self.assertEqual(boxscore.players({}), {})


class Run(unittest.TestCase):
    def setUp(self) -> None:
        self.state = ledger.BetAlertState(3, 0, {})
        self.sent: list[push.Message] = []
        self.rows: list[dict] = []
        self.asked = 0
        self.status = "sent"
        self.mem = ba.Memory()

        def state(_t: object, **_: object) -> ledger.BetAlertState:
            self.asked += 1
            return self.state
        for name, fn in (("bet_alert_state", state), ("bet_alert_legs", lambda t, **_: {}), ("bet_alert_save", lambda r, **_: self.rows.extend(r))):
            p = mock.patch.object(ledger, name, fn)
            p.start()
            self.addCleanup(p.stop)

    def send(self, m: push.Message) -> list:
        self.sent.append(m)
        return [SimpleNamespace(notification_id=len(self.sent), status=self.status)]

    def go(self, minutes: float, *bets: ba.Seen, now: datetime = NOW) -> str:
        return ba.run(self.mem, bets, now + timedelta(minutes=minutes), send=self.send, box=lambda *_: {})

    def test_once_and_written_down(self) -> None:
        for i in range(4):
            self.go(i, bet(6.73, pays=6.12))
        self.assertEqual(len(self.sent), 1)
        self.assertEqual([(r["kind"], r["step"], r["offer"], r["notification"]) for r in self.rows], [("worth", 6, 6.12, 1), ("offer", None, 6.12, 1)])

    def test_a_restart_reads_what_was_said(self) -> None:
        self.state = ledger.BetAlertState(3, 1, {"B1": (6.0, 0.0)})
        self.go(0, bet(7))
        self.assertEqual(self.go(1, bet(7)), "alerts=0")
        self.go(2, bet(13))
        self.assertEqual(self.go(3, bet(13)), "alerts=1")

    def test_a_failed_write_never_pushes_twice(self) -> None:
        with mock.patch.object(ledger, "bet_alert_save", side_effect=RuntimeError("down")):
            self.go(0, bet(4))
            with self.assertRaises(RuntimeError):
                self.go(1, bet(4))
            self.go(2, bet(4))
        self.assertEqual(len(self.sent), 1)

    def test_nothing_near_asks_nothing(self) -> None:
        self.go(0, bet(1.9))
        self.go(1, bet(1.9))
        self.assertEqual(self.asked, 0)

    def test_an_old_pricing_does_not_count(self) -> None:
        self.go(0, bet(4))
        self.assertEqual(self.go(30, bet(4)), "alerts=0")
        self.assertEqual(self.go(31, bet(4)), "alerts=1")

    def test_quiet_hours(self) -> None:
        for hour, want in ((0, 1), (1, 0), (7, 0), (8, 1)):
            self.mem, self.sent = ba.Memory(), []
            at = datetime(2026, 12, 29, hour, 10, tzinfo=ba.CHICAGO).astimezone(UTC)
            self.go(0, bet(4), now=at)
            self.go(1, bet(4), now=at)
            self.assertEqual(len(self.sent), want, hour)

    def test_eight_a_night_offers_first(self) -> None:
        self.state = ledger.BetAlertState(3, 6, {})
        bets = [bet(9, ticker="W1"), bet(5, ticker="W2"), bet(2.5, pays=2.4, ticker="O1")]
        self.go(0, *bets)
        self.go(1, *bets)
        self.assertEqual([m.tag for m in self.sent], ["bet-O1", "bet-W1"])

    def test_nobody_got_it(self) -> None:
        self.status = "failed"
        self.go(0, bet(4))
        self.assertIn("not delivered", self.go(1, bet(4)))
        self.go(2, bet(4))
        self.assertEqual((len(self.sent), self.rows), (1, []))
        self.status = "sent"
        for i in (5, 6):
            self.go(i, bet(4))
        self.assertEqual((len(self.sent), len(self.rows)), (2, 1))

    def test_no_phone_is_not_a_crash(self) -> None:
        with mock.patch.object(self, "send", side_effect=push.PushError("no devices")):
            self.go(0, bet(4))
            self.assertIn("not delivered", self.go(1, bet(4)))


if __name__ == "__main__":
    unittest.main()
