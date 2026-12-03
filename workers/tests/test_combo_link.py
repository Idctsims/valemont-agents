"""consensus/combo_link.py: which Kalshi collection takes a ticket's legs, and the combo's URL."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from consensus import combo_link as cl
from venues.kalshi.combo_signer import ComboLeg

COLLECTIONS = json.loads((Path(__file__).parent / "fixtures/mve_collections.json").read_text(encoding="utf-8"))[
    "multivariate_contracts"]
A, C, P = "KXTGAME-26DEC03AAABBB", "KXTGAME-26DEC03CCCDDD", "KXTPTS-26DEC03CCCDDD"


def leg(event: str, side: str = "yes", n: int = 1) -> ComboLeg:
    return ComboLeg(f"{event}-M{n}", event, side)  # type: ignore[arg-type]


class Url(unittest.TestCase):
    def test_combo_url(self) -> None:
        self.assertEqual(cl.kalshi_url("KXMVESPORTSMULTIGAMEEXTENDED-S2025FF28EE26947"),
                         "https://kalshi.com/markets/kxmvesportsmultigameextended/kxmvesportsmultigameextended/"
                         "kxmvesportsmultigameextended-s2025ff28ee26947")

    def test_a_ticker_with_no_dash_is_its_own_series(self) -> None:
        self.assertEqual(cl.kalshi_url("KXABC"), "https://kalshi.com/markets/kxabc/kxabc/kxabc")


class PickCollection(unittest.TestCase):
    def test_the_sports_collection_is_preferred(self) -> None:
        self.assertEqual(cl.pick_collection(COLLECTIONS, [leg(A), leg(C), leg(P)]),
                         ("KXMVESPORTSMULTIGAMEEXTENDED-R", None))

    def test_without_a_sports_collection_the_lexically_first(self) -> None:
        others = [c for c in COLLECTIONS if "SPORTS" not in c["series_ticker"]]
        self.assertEqual(cl.pick_collection(others, [leg(A), leg(C)]), ("KXMVECROSSCATEGORY-R", None))

    def test_an_event_in_no_collection(self) -> None:
        self.assertEqual(cl.pick_collection(COLLECTIONS, [leg(A), leg("KXOTHER-26DEC03XXXYYY")]),
                         (None, "no Kalshi combo collection takes these legs"))

    def test_a_no_leg_on_a_yes_only_event(self) -> None:
        self.assertEqual(cl.pick_collection(COLLECTIONS, [leg(A), leg(P, "no")]),
                         (None, f"{P}: YES only in a combo"))

    def test_more_legs_than_an_event_allows(self) -> None:
        self.assertEqual(cl.pick_collection(COLLECTIONS, [leg(A, n=1), leg(A, n=2), leg(C)]),
                         (None, "too many legs for one Kalshi combo"))

    def test_an_event_without_a_cap_takes_several(self) -> None:
        self.assertEqual(cl.pick_collection(COLLECTIONS, [leg(C, n=1), leg(C, n=2), leg(A)])[0],
                         "KXMVESPORTSMULTIGAMEEXTENDED-R")

    def test_collection_caps(self) -> None:
        capped = [dict(COLLECTIONS[1], size_max=2)]
        self.assertEqual(cl.pick_collection(capped, [leg(A), leg(C), leg(P)]),
                         (None, "too many legs for one Kalshi combo"))
        self.assertEqual(cl.pick_collection(COLLECTIONS, [leg(A)]), (None, "too few legs for a Kalshi combo"))
        all_yes = [dict(COLLECTIONS[1], is_all_yes=True)]
        self.assertEqual(cl.pick_collection(all_yes, [leg(A), leg(C, "no")]),
                         (None, "this Kalshi combo collection takes YES legs only"))
        single = [dict(COLLECTIONS[1], is_single_market_per_event=True)]
        self.assertEqual(cl.pick_collection(single, [leg(C, n=1), leg(C, n=2)]),
                         (None, "too many legs for one Kalshi combo"))

    def test_nothing_listed(self) -> None:
        self.assertEqual(cl.pick_collection([], [leg(A), leg(C)]),
                         (None, "no Kalshi combo collection takes these legs"))


if __name__ == "__main__":
    unittest.main()
