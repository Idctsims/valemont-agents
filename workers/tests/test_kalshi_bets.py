"""What each Kalshi bet cost, returned and made (design §6). Exact figures, no I/O."""

from __future__ import annotations

import unittest
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D

from venues.kalshi.bets import Fill, Position, Settlement, work_out

T0 = datetime(2026, 12, 20, 18, tzinfo=UTC)
END = T0 + timedelta(days=1)


def f(side: str, n: str, yes: str, fee: str = "0", *, at: int = 0, id: str = "") -> Fill:
    return Fill(id or f"f{at}", "T", side, D(n), D(yes), 1 - D(yes), D(fee), T0 + timedelta(minutes=at))  # type: ignore[arg-type]


def s(result: str, revenue: str, yes: str = "0", no: str = "0") -> Settlement:
    return Settlement("T", result, D(yes), D(no), D(revenue), END)


def held(contracts: str, fees: str = "0", realised: str = "0", settled: bool = False) -> Position:
    return Position(D(contracts), D(realised), D(fees), settled, END)


class Money(unittest.TestCase):
    def test_a_winner(self) -> None:
        b = work_out([f("yes", "10", "0.40", "0.17")], s("yes", "10", yes="10"), None)
        self.assertEqual((b.status, b.staked, b.fees, b.got_back, b.profit), ("won", D("4.17"), D("0.17"), D(10), D("5.83")))
        self.assertEqual((b.side, b.contracts, b.avg_price, b.at_risk, b.closed_at, b.check),
                         ("yes", D(10), D("0.40"), 0, END, None))

    def test_a_loser(self) -> None:
        b = work_out([f("yes", "10", "0.40", "0.17")], s("no", "0", yes="10"), None)
        self.assertEqual((b.status, b.profit), ("lost", D("-4.17")))

    def test_no_side(self) -> None:
        b = work_out([f("no", "10", "0.40")], s("no", "10", no="10"), None)
        self.assertEqual((b.side, b.status, b.avg_price, b.profit), ("no", "won", D("0.60"), D(4)))

    def test_sold_early(self) -> None:
        """Bought 10 NO at 60c, sold them (a YES-direction trade) at NO 70c."""
        b = work_out([f("no", "10", "0.40", "0.10"), f("yes", "10", "0.30", "0.05", at=5)], None, None)
        self.assertEqual((b.status, b.side, b.staked, b.got_back, b.profit), ("sold", "no", D("6.15"), D(7), D("0.85")))
        self.assertEqual((b.closed_at, b.at_risk, b.check), (T0 + timedelta(minutes=5), 0, None))

    def test_sold_out_and_the_market_settled_later(self) -> None:
        """Nothing was held at the end: it stays a sale, on the day it was sold."""
        b = work_out([f("yes", "10", "0.40"), f("no", "10", "0.60", at=5)], s("no", "0"), None)
        self.assertEqual((b.status, b.profit, b.closed_at, b.check), ("sold", D(2), T0 + timedelta(minutes=5), None))

    def test_partly_sold_then_settled(self) -> None:
        b = work_out([f("yes", "10", "0.40"), f("no", "4", "0.60", at=5)], s("yes", "6", yes="6"), None)
        self.assertEqual((b.got_back, b.staked, b.profit, b.status, b.contracts, b.check),
                         (D("8.40"), D(4), D("4.40"), "won", D(10), None))

    def test_partly_sold_and_open(self) -> None:
        b = work_out([f("yes", "10", "0.40", "0.20"), f("no", "4", "0.60", "0.10", at=5)], None, held("6", "0.30"))
        self.assertEqual((b.status, b.contracts, b.closed_at, b.to_win), ("open", D(6), None, D(6)))
        # 6 x 0.40 plus 6/10 of the buying fee is still at risk; the 4 sold made 0.80 less their fees.
        self.assertEqual((b.at_risk, b.realised, b.profit), (D("2.52"), D("0.62"), None))
        self.assertEqual(b.got_back - (b.staked - b.at_risk), b.realised)

    def test_a_trade_that_flips_sides(self) -> None:
        b = work_out([f("yes", "5", "0.40"), f("no", "8", "0.50", "0.16", at=5)], None, held("-3", "0.16"))
        self.assertEqual((b.side, b.contracts, b.got_back), ("no", D(3), D("2.50")))
        self.assertEqual((b.at_risk, b.realised, b.check), (D("1.56"), D("0.40"), None))

    def test_scalar_and_postponed_pay_what_kalshi_paid(self) -> None:
        for result, paid in (("scalar", "3.70"), ("", "5.00")):
            b = work_out([f("yes", "10", "0.40")], s(result, paid, yes="10"), None)
            self.assertEqual((b.status, b.profit), ("settled", D(paid) - 4))

    def test_an_event_that_does_not_net(self) -> None:
        """10 YES at 40c and 4 NO at 50c, both held to the end: 9.00 back or 4.00, never 2.00 more."""
        fills = [f("yes", "10", "0.40"), f("no", "4", "0.50", at=5)]
        for result, revenue in (("yes", "10"), ("no", "4")):
            b = work_out(fills, s(result, revenue, yes="10", no="4"), None)
            self.assertEqual((b.profit, b.check), (D(revenue) - 4 - 2, None))

    def test_cashed_out_then_the_market_settled(self) -> None:
        """Kalshi's counts are everything bought and sold; it pays only what was still held (2026-12-28)."""
        b = work_out([f("yes", "1000", "0.001", "0.06"), f("no", "1000", "0.003", "0.10", at=5)],
                     s("no", "0", yes="1000", no="1000"), None)
        self.assertEqual((b.status, b.staked, b.got_back, b.profit), ("sold", D("1.16"), D(3), D("1.84")))
        self.assertEqual((b.closed_at, b.check), (T0 + timedelta(minutes=5), None))

    def test_part_cashed_out_and_the_rest_settled(self) -> None:
        fills = [f("yes", "100", "0.01"), f("no", "25", "0.20", at=5)]
        won = work_out(fills, s("yes", "75", yes="100", no="25"), None)
        self.assertEqual((won.status, won.got_back, won.profit, won.check), ("won", D(80), D(79), None))
        lost = work_out(fills, s("no", "0", yes="100", no="25"), None)
        self.assertEqual((lost.status, lost.got_back, lost.profit, lost.check), ("lost", D(5), D(4), None))

    def test_a_payout_the_counts_cannot_explain_is_not_a_profit(self) -> None:
        b = work_out([f("yes", "10", "0.40"), f("no", "4", "0.50", at=5)], s("yes", "7", yes="10", no="4"), None)
        self.assertIsNone(b.profit)
        self.assertIn("paid $7.00", b.check or "")

    def test_order_is_by_time_not_by_arrival(self) -> None:
        fills = [f("no", "10", "0.60", at=5), f("yes", "10", "0.40")]
        b = work_out(fills, None, None)
        self.assertEqual((b.side, b.status, b.profit), ("yes", "sold", D(2)))
        self.assertEqual(b, work_out(fills[::-1], None, None))

    def test_bought_again_after_selling(self) -> None:
        b = work_out([f("yes", "10", "0.40"), f("no", "10", "0.50", at=5), f("yes", "10", "0.20", at=9)],
                     s("yes", "10", yes="10"), None)
        self.assertEqual((b.staked, b.got_back, b.profit, b.avg_price), (D(6), D(15), D(9), D("0.30")))


class TheCheck(unittest.TestCase):
    """What Kalshi's own figures must agree with. A bet that cannot be explained has no profit."""

    def test_a_settlement_before_its_trades(self) -> None:
        b = work_out([], s("yes", "10", yes="10"), None)
        self.assertEqual((b.profit, b.staked, b.got_back), (None, 0, D(10)))
        self.assertIn("trades", b.check or "")

    def test_missing_trades(self) -> None:
        b = work_out([f("yes", "6", "0.40")], s("yes", "10", yes="10"), None)
        self.assertIsNone(b.profit)
        self.assertIn("10", b.check or "")
        b = work_out([f("yes", "6", "0.40")], None, held("10"))
        self.assertEqual(b.status, "open")
        self.assertIn("contracts", b.check or "")

    def test_fees_and_realised(self) -> None:
        fills = [f("yes", "10", "0.40", "0.17")]
        self.assertIsNone(work_out(fills, None, held("10", "0.18")).check)
        self.assertIn("fees", work_out(fills, None, held("10", "0.19")).check or "")
        sold = [*fills, f("no", "10", "0.60", at=5)]
        self.assertIsNone(work_out(sold, None, held("0", "0.17", "2.00")).check)
        self.assertIn("profit", work_out(sold, None, held("0", "0.17", "1.90")).check or "")

    def test_an_old_bet_known_only_by_its_position(self) -> None:
        b = work_out([f("yes", "10", "0.40", "0.17")], None, held("0", "0.17", "6.00", settled=True))
        self.assertEqual((b.status, b.profit, b.got_back, b.closed_at, b.check),
                         ("settled", D("5.83"), D(10), END, None))

    def test_an_old_bet_with_no_trades_left_is_over_not_open(self) -> None:
        b = work_out([], None, held("0", "0.17", "6.00", settled=True))
        self.assertEqual((b.status, b.profit, b.closed_at, b.at_risk), ("settled", None, END, 0))
        self.assertIn("trades", b.check or "")

    def test_nothing_at_all_is_an_error(self) -> None:
        with self.assertRaises(ValueError):
            work_out([], None, None)


if __name__ == "__main__":
    unittest.main()
