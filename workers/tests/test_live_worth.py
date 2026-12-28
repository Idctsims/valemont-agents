"""What an open parlay is worth right now (My Bets, live): prices to chances, the
offer after its fee, and the chance of every leg. Pure: no database, no network."""

from __future__ import annotations

import math
import unittest

from consensus import correlation as cr, live_worth as lw
from consensus.live_worth import Leg, Pricer, pays_now, weighted, yes_chance

from tests.test_correlation import T, leg, win


def quote(bid: str = "0.4000", ask: str = "0.4400", **extra: object) -> dict:
    return {"status": "active", "result": "", "yes_bid_dollars": bid, "yes_ask_dollars": ask, "no_bid_dollars": "0.5600",
            "yes_bid_size_fp": "50.00", "yes_ask_size_fp": "20.00", **extra}


class Chances(unittest.TestCase):
    def test_the_middle_of_a_two_sided_price(self) -> None:
        self.assertAlmostEqual(yes_chance(quote())[0], 0.42)
        self.assertEqual(yes_chance(quote("0.0000", "0.0600")), (0.03, False))

    def test_a_price_that_says_nothing(self) -> None:
        for bid, ask in (("0.0000", "1.0000"), ("0.0000", "0.0000"), ("0.3000", "0.5100"), ("0.5000", "0.4000"), (None, None), ("x", "y")):
            self.assertEqual(yes_chance(quote(bid, ask)), (None, False), (bid, ask))

    def test_never_certain_while_it_trades(self) -> None:
        self.assertEqual(yes_chance(quote("0.9990", "1.0000"))[0], 0.995)
        self.assertEqual(yes_chance(quote("0.0000", "0.0010"))[0], 0.005)

    def test_over(self) -> None:
        self.assertEqual(yes_chance(quote(status="determined", result="yes")), (1.0, True))
        self.assertEqual(yes_chance(quote(status="finalized", result="no")), (0.0, True))
        self.assertEqual(yes_chance(quote(status="finalized", result="scalar", settlement_value_dollars="0.3500")), (0.35, True))
        self.assertEqual(yes_chance(quote(status="finalized", result="scalar", settlement_value_dollars="")), (None, True))
        self.assertFalse(yes_chance(quote(status="active", result="yes"))[1])


class Offer(unittest.TestCase):
    def test_after_kalshis_fee(self) -> None:
        self.assertAlmostEqual(pays_now(quote(), "yes", 50), 50 * (0.40 - 0.07 * 0.4 * 0.6))
        self.assertAlmostEqual(pays_now(quote(), "no", 20), 20 * (0.56 - 0.07 * 0.56 * 0.44))

    def test_none_unless_the_whole_bet_can_be_sold(self) -> None:
        self.assertIsNone(pays_now(quote(), "yes", 50.01))
        self.assertIsNone(pays_now(quote(), "no", 21))
        self.assertIsNone(pays_now(quote("0.0000"), "yes", 1))
        self.assertIsNone(pays_now(quote(status="closed"), "yes", 1))


class Sampler(unittest.TestCase):
    def test_agrees_with_the_bivariate(self) -> None:
        for r in (-0.4, 0.15, 0.6):
            sig = [[1.0, r], [r, 1.0]]
            exact = cr.rect2(0.3, math.inf, -0.2, math.inf, r)
            self.assertAlmostEqual(weighted([0.3, -0.2], [math.inf] * 2, sig, ["a", "b"]) / exact, 1.0, delta=0.02)

    def test_agrees_with_the_pricers_own_simulation(self) -> None:
        k = 6
        sig = [[1.0 if i == j else 0.25 for j in range(k)] for i in range(k)]
        lo, hi, keys = [-0.5, 0.0, 0.2, -1.0, -0.3, 0.1], [math.inf] * k, list("abcdef")
        want = cr.joint(lo, hi, sig, keys, draws=100_000, draws_max=100_000).p
        self.assertAlmostEqual(weighted(lo, hi, sig, keys) / want, 1.0, delta=0.05)

    def test_the_same_legs_give_the_same_answer(self) -> None:
        sig = [[1.0, 0.3, 0.3], [0.3, 1.0, 0.3], [0.3, 0.3, 1.0]]
        a = [weighted([0.0] * 3, [math.inf] * 3, sig, ["a", "b", "c"]) for _ in range(2)]
        self.assertEqual(a[0], a[1])


class WholeBet(unittest.TestCase):
    def price(self, rows: list, p: dict[str, float], **sides: str) -> float:
        legs = [Leg(r.market_ticker, r.event_ticker, sides.get(r.market_ticker, "yes")) for r in rows]
        return Pricer(T).chance(legs, {(x.m, x.s): p[x.m] for x in legs}, {r.market_ticker: r for r in rows})

    def test_other_games_multiply(self) -> None:
        a, b = win("KC", 0.5, game="G1"), win("BUF", 0.5, game="G2")
        self.assertAlmostEqual(self.price([a, b], {a.market_ticker: 0.6, b.market_ticker: 0.5}), 0.30)

    def test_one_game_moves_together_and_uses_the_live_price(self) -> None:
        qb, kc = leg("QB", stat="passing yards"), win("KC", 0.5)
        got = self.price([qb, kc], {"QB": 0.7, kc.market_ticker: 0.6})
        self.assertGreater(got, 0.42)
        self.assertLess(got, 0.60)

    def test_a_leg_in_drops_out_and_a_leg_out_ends_it(self) -> None:
        qb, kc = leg("QB", stat="passing yards"), win("KC", 0.5)
        self.assertAlmostEqual(self.price([qb, kc], {"QB": 1.0, kc.market_ticker: 0.6}), 0.6)
        self.assertEqual(self.price([qb, kc], {"QB": 0.0, kc.market_ticker: 0.6}), 0.0)

    def test_the_no_side_takes_its_own_chance(self) -> None:
        kc = win("KC", 0.5)
        self.assertAlmostEqual(self.price([kc], {kc.market_ticker: 0.3}, **{kc.market_ticker: "no"}), 0.3)

    def test_a_market_the_board_never_had_multiplies(self) -> None:
        legs = [Leg("X1", "S-G1", "yes"), Leg("X2", "S-G1", "yes")]
        self.assertAlmostEqual(Pricer(T).chance(legs, {("X1", "yes"): 0.5, ("X2", "yes"): 0.4}, {}), 0.20)

    def test_legs_the_pricer_refuses_beside_each_other_still_price(self) -> None:
        pts = leg("P", series="KXNBAPTS", league="nba", sport="Basketball", stat="points", team="LAL")
        pra = leg("PRA", series="KXNBAPRA", league="nba", sport="Basketball", stat="points + rebounds + assists", team="LAL")
        with self.assertRaises(cr.Refused):
            lw.structure([pts, pra], T)
        self.assertAlmostEqual(self.price([pts, pra], {"P": 0.5, "PRA": 0.6}), 0.30)

    def test_a_game_is_worked_out_again_only_when_a_price_moves(self) -> None:
        qb, kc = leg("QB", stat="passing yards"), win("KC", 0.5)
        legs, board = [Leg("QB", "e", "yes"), Leg(kc.market_ticker, "e", "yes")], {"QB": qb, kc.market_ticker: kc}
        pricer = Pricer(T)
        for q, games in ((0.7, 1), (0.7, 1), (0.71, 2)):
            pricer.chance(legs, {("QB", "yes"): q, (kc.market_ticker, "yes"): 0.6}, board)
            self.assertEqual(len(pricer._seen), games)


if __name__ == "__main__":
    unittest.main()
