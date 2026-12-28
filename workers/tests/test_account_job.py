"""The kalshi_account job: one complete read or nothing (My Bets design §7). Fakes only."""

from __future__ import annotations

import unittest
from datetime import UTC, datetime, timedelta
from decimal import Decimal as D
from typing import Any
from unittest import mock

from core import ledger
from venues.kalshi import account_job as aj
from venues.kalshi.account_reader import AccountAuthError, AccountError, AccountScopeError
from venues.kalshi.client import KalshiError, KalshiNotFound

NOW = datetime(2026, 12, 28, 21, tzinfo=UTC)


def fill(id: str, ticker: str = "T", side: str = "yes", n: str = "10.00", yes: str = "0.4000", fee: str = "0.1700",
         at: str = "2026-12-27T18:00:00.123Z") -> dict[str, Any]:
    return {"fill_id": id, "ticker": ticker, "market_ticker": ticker, "outcome_side": side, "count_fp": n,
            "yes_price_dollars": yes, "no_price_dollars": str(1 - D(yes)), "fee_cost": fee, "created_time": at}


def settled(ticker: str = "T", result: str = "yes", yes: str = "10.00", no: str = "0.00", back: str = "10.0000") -> dict:
    return {"ticker": ticker, "event_ticker": "E", "market_result": result, "yes_count_fp": yes, "no_count_fp": no,
            "revenue": 999, "revenue_dollars": back, "fee_cost": "0.1700", "settled_time": "2026-12-28T04:00:00Z"}


def position(ticker: str = "T", n: str = "10.00", fees: str = "0.1700", made: str = "0.0000") -> dict:
    return {"ticker": ticker, "position_fp": n, "realized_pnl_dollars": made, "fees_paid_dollars": fees,
            "last_updated_ts": "2026-12-27T18:00:00Z"}


class FakeReader:
    def __init__(self, **rows: Any) -> None:
        self.rows, self.asked = rows, []

    def _give(self, name: str, *args: Any) -> Any:
        self.asked.append((name, *args))
        got = self.rows.get(name, [])
        if isinstance(got, Exception):
            raise got
        return iter(got)

    def check_scopes(self) -> None:
        self._give("scopes")

    def fills(self, *, min_ts):
        return self._give("fills", min_ts)

    def settlements(self, *, min_ts):
        return self._give("settlements", min_ts)

    def positions(self, *, settled=False):
        return self._give("settled_positions" if settled else "positions")

    def archived_fills(self):
        return self._give("archived_fills")

    def archived_positions(self):
        return self._give("archived_positions")


class Store:
    """The ledger's My Bets functions, in memory."""

    def __init__(self) -> None:
        self.state = ledger.MyBetsState("not_connected", None, None, None)
        self.detail: str | None = None
        self.fills: dict[str, dict] = {}
        self.settlements: dict[str, dict] = {}
        self.bets: dict[str, dict] = {}
        self.markets: dict[str, dict] = {}
        self.legs: dict[str, dict] = {}
        self.games: dict[str, str] = {}
        self.writes = 0

    def status(self, status, detail, **_):
        self.state = ledger.MyBetsState(status, self.state.fills_from, self.state.settlements_from, self.state.backfilled_at)
        self.detail = detail

    def save(self, fills, settlements, read_at, work, **_):
        touched, nf, ns = set(), 0, 0
        for f in fills:
            if f["id"] not in self.fills:
                self.fills[f["id"]] = f
                touched.add(f["ticker"])
                nf += 1
        for s in settlements:
            if s["ticker"] not in self.settlements:
                self.settlements[s["ticker"]] = s
                touched.add(s["ticker"])
                ns += 1
        touched |= {t for t, b in self.bets.items() if b["status"] == "open" or b["check"]}

        def load(ts):
            by: dict[str, list] = {}
            for f in self.fills.values():
                if f["ticker"] in ts:
                    by.setdefault(f["ticker"], []).append(
                        tuple(f[k] for k in ("id", "ticker", "side", "count", "yes_price", "no_price", "fee", "at")))
            return by, {t: tuple(s[k] for k in ("ticker", "result", "yes_count", "no_count", "revenue", "at"))
                        for t, s in self.settlements.items() if t in ts}
        changed = 0
        for row in work(touched, load):
            changed += self.bets.get(row["ticker"]) != row
            self.bets[row["ticker"]] = row
        self.writes += nf + ns + changed
        self.state = ledger.MyBetsState("connected", read_at, read_at, self.state.backfilled_at or read_at)
        return nf, ns, changed

    def undescribed(self, limit, **_):
        return [t for t in self.bets if t not in self.markets][:limit]

    def describe(self, row, **_):
        self.markets[row["ticker"]] = row

    def legs_due(self, limit, **_):
        for m in self.markets.values():
            for l in m["legs"] or ([] if m["combo"] else [{"m": m["ticker"], "e": m["event"]}]):
                self.legs.setdefault(l["m"], {"ticker": l["m"], "event": l["e"], "result": None})
        return [t for t, l in self.legs.items() if l["result"] is None][:limit]

    def legs_save(self, rows, **_):
        for r in rows:
            self.legs[r["ticker"]] = {**self.legs[r["ticker"]], **{k: v for k, v in r.items() if v is not None}}

    def games_due(self, limit, **_):
        return sorted({l["event"] for l in self.legs.values() if l["event"] and l["event"] not in self.games})[:limit]

    def game_save(self, event, game, **_):
        self.games[event] = game


class FakeClient:
    def __init__(self, **bodies: Any) -> None:
        self.bodies, self.asked = {k.replace("__", "/"): v for k, v in bodies.items()}, []

    def get(self, path: str, **params: Any) -> Any:
        self.asked.append(path)
        if "tickers" in params:                                    # a batch: what it knows, no word on the rest
            found = [self.bodies.get(f"{path.strip('/')}/{t}") for t in params["tickers"].split(",")]
            for f in found:
                if isinstance(f, Exception) and not isinstance(f, KalshiNotFound):
                    raise f
            return {"markets": [f["market"] for f in found if isinstance(f, dict)]}
        got = self.bodies.get(path.strip("/"), KalshiNotFound(path))
        if isinstance(got, Exception):
            raise got
        return got


def market(ticker: str, words: str, event: str = "E", **extra: Any) -> dict:
    return {"market": {"ticker": ticker, "event_ticker": event, "title": f"{words}?", "yes_sub_title": words,
                       "no_sub_title": words, **extra}}


class JobCase(unittest.TestCase):
    def setUp(self) -> None:
        self.store = Store()
        aj._scopes_ok_on, aj._worked_out = None, False
        for name, fn in (("my_bets_state", lambda **_: self.store.state), ("my_bets_status", self.store.status),
                         ("my_bets_save", self.store.save), ("my_bets_undescribed", self.store.undescribed),
                         ("my_bets_settled", lambda **_: set(self.store.settlements)),
                         ("my_bets_describe", self.store.describe), ("my_bet_legs_due", self.store.legs_due),
                         ("my_bet_legs_save", self.store.legs_save), ("my_bet_games_due", self.store.games_due),
                         ("my_bet_game_save", self.store.game_save)):
            p = mock.patch.object(ledger, name, fn)
            p.start()
            self.addCleanup(p.stop)

    def run_job(self, reader, client=None, now=NOW) -> str:
        return aj.account_job(reader=reader, client=client or FakeClient(), now=now)


class Reading(JobCase):
    def test_no_key_is_idle_not_a_failure(self) -> None:
        with mock.patch.object(aj.AccountReader, "from_env", return_value=None):
            self.assertIn("not set", aj.account_job(now=NOW))
        self.assertEqual(self.store.state.status, "not_connected")
        self.assertIsNone(self.store.state.fills_from)

    def test_the_first_read_goes_all_the_way_back(self) -> None:
        r = FakeReader(archived_fills=[fill("a", "OLD")], fills=[fill("a", "OLD"), fill("b")],
                       settlements=[settled()], archived_positions=[position("OLD", "0.00", made="6.0000")])
        self.run_job(r)
        self.assertEqual(set(self.store.fills), {"a", "b"})       # the same trade from both places, once
        self.assertEqual({t: b["profit"] for t, b in self.store.bets.items()}, {"T": D("5.83"), "OLD": D("5.83")})
        self.assertEqual(self.store.state.fills_from, NOW)

    def test_a_new_process_works_settled_bets_out_again_once(self) -> None:
        self.run_job(FakeReader(fills=[fill("a")], settlements=[settled()]))
        self.store.bets["T"] = {**self.store.bets["T"], "profit": D("-99")}
        self.run_job(FakeReader())
        self.assertEqual(self.store.bets["T"]["profit"], D("-99"))
        aj._worked_out = False
        self.assertIn("bets changed=1", self.run_job(FakeReader()))
        self.assertEqual(self.store.bets["T"]["profit"], D("5.83"))

    def test_the_next_read_starts_before_the_last_one_ended(self) -> None:
        self.run_job(FakeReader())
        r = FakeReader()
        self.run_job(r, now=NOW + timedelta(minutes=5))
        asked = dict((a[0], a[1:]) for a in r.asked)
        self.assertEqual(asked["fills"], (int((NOW - timedelta(hours=1)).timestamp()),))
        self.assertEqual(asked["settlements"], (int((NOW - timedelta(days=1)).timestamp()),))
        self.assertNotIn("archived_fills", asked)
        self.assertNotIn("scopes", asked)                          # once a Chicago day

    def test_the_same_read_twice_writes_nothing(self) -> None:
        rows = dict(fills=[fill("a")], positions=[position()])
        self.run_job(FakeReader(**rows))
        before = self.store.writes
        self.run_job(FakeReader(**rows))
        self.assertEqual(self.store.writes, before)

    def test_a_read_cut_short_saves_nothing(self) -> None:
        with self.assertRaises(AccountError):
            self.run_job(FakeReader(fills=[fill("a")], settlements=AccountError("no answer")))
        self.assertEqual((self.store.fills, self.store.state.fills_from, self.store.state.status), ({}, None, "failed"))
        r = FakeReader(archived_fills=[fill("a")])
        self.run_job(r)
        self.assertIn(("archived_fills",), r.asked)                # still the first read

    def test_a_bet_settles_and_an_open_one_is_checked(self) -> None:
        self.run_job(FakeReader(fills=[fill("a"), fill("b", "U")], positions=[position(), position("U", "9.00")]))
        self.assertEqual(self.store.bets["T"]["status"], "open")
        self.assertIn("9 contracts", self.store.bets["U"]["check"])
        note = self.run_job(FakeReader(settlements=[settled()], positions=[position("U")]))
        self.assertEqual((self.store.bets["T"]["status"], self.store.bets["T"]["profit"]), ("won", D("5.83")))
        self.assertIsNone(self.store.bets["U"]["check"])
        self.assertIn("check=0", note)

    def test_a_position_without_trades_still_shows(self) -> None:
        self.run_job(FakeReader(positions=[position("GHOST"), position("DONE", "0.00")]))
        self.assertEqual(set(self.store.bets), {"GHOST"})
        self.assertIsNotNone(self.store.bets["GHOST"]["check"])

    def test_the_note_never_carries_an_amount(self) -> None:
        note = self.run_job(FakeReader(fills=[fill("a")], settlements=[settled()]))
        for amount in ("5.83", "4.17", "$"):
            self.assertNotIn(amount, note)

    def test_a_changed_row_is_loud_and_saves_nothing(self) -> None:
        for key in ("fill_id", "outcome_side", "count_fp", "yes_price_dollars", "fee_cost"):
            bad = fill("a")
            del bad[key]
            with self.subTest(key), self.assertRaisesRegex(AccountError, key):
                self.run_job(FakeReader(fills=[bad]))
        bad = settled()
        del bad["revenue_dollars"]
        with self.assertRaisesRegex(AccountError, "revenue_dollars"):
            self.run_job(FakeReader(settlements=[bad]))
        self.assertEqual((self.store.fills, self.store.settlements), ({}, {}))


class Refusals(JobCase):
    def test_a_key_that_can_do_more_reads_nothing(self) -> None:
        r = FakeReader(scopes=AccountScopeError("the Kalshi key can do more than read"), fills=[fill("a")])
        with self.assertRaises(AccountScopeError):
            self.run_job(r)
        self.assertEqual(r.asked, [("scopes",)])
        self.assertEqual((self.store.state.status, self.store.detail), ("refused", "the Kalshi key can do more than read"))

    def test_a_revoked_key(self) -> None:
        self.run_job(FakeReader(fills=[fill("a")]))
        with self.assertRaises(AccountAuthError):
            self.run_job(FakeReader(fills=AccountAuthError(401)))
        self.assertEqual((self.store.state.status, self.store.detail), ("refused", "Kalshi key refused (401)"))
        self.assertIn("T", self.store.bets)                        # what was read stays
        r = FakeReader()
        self.run_job(r)
        self.assertIn(("scopes",), r.asked)                        # checked again after a refusal

    def test_a_key_that_does_not_parse_is_refused_in_words(self) -> None:
        with mock.patch.object(aj.AccountReader, "from_env", side_effect=ValueError("the read key has no PEM")), \
                self.assertRaises(ValueError):
            aj.account_job(now=NOW)
        self.assertEqual(self.store.state.status, "refused")


class Words(JobCase):
    LEGS = [{"event_ticker": "G1", "market_ticker": "L1", "side": "no"},
            {"event_ticker": "G1", "market_ticker": "L2", "side": "yes"}]

    def test_a_single_and_a_combo(self) -> None:
        c = FakeClient(markets__T=market("T", "Lakers", "G1"), events__G1={"event": {"title": "Lakers at Suns"}},
                       markets__C=market("C", "no Tie,yes Over 1.5", "CE", mve_collection_ticker="X",
                                         mve_selected_legs=self.LEGS, allowed_leg_misses=0),
                       markets__L1=market("L1", "Tie", "G1"), markets__L2=market("L2", "Over 1.5", "G1"))
        note = self.run_job(FakeReader(fills=[fill("a"), fill("b", "C")]), c)
        self.assertEqual(self.store.markets["T"], {
            "ticker": "T", "event": "G1", "title": "Lakers?", "yes_label": "Lakers", "no_label": "Lakers",
            "combo": False, "legs": [], "misses": None})
        m = self.store.markets["C"]
        self.assertEqual((m["combo"], m["misses"]), (True, 0))
        self.assertEqual(m["legs"], [{"m": "L1", "e": "G1", "s": "no"}, {"m": "L2", "e": "G1", "s": "yes"}])
        self.assertEqual({t: l["title"] for t, l in self.store.legs.items()}, {"T": "Lakers?", "L1": "Tie?", "L2": "Over 1.5?"})
        self.assertEqual(self.store.games, {"G1": "Lakers at Suns"})
        self.assertEqual(sorted(c.asked), ["/events/G1", "/markets", "/markets"])       # both bets, then all their legs
        self.assertIn("named=2, unnamed=0, legs=3 (0 settled), games=1", note)

    def test_a_legs_result_waits_until_kalshi_has_paid(self) -> None:
        paid = {"result": "no", "expiration_value": "8", "settlement_ts": "2026-12-28T04:00:00Z"}
        c = FakeClient(markets__C=market("C", "x", "CE", mve_selected_legs=self.LEGS),
                       markets__L1=market("L1", "Tie", "G1", status="determined", **paid),
                       markets__L2=market("L2", "Over 1.5", "G1", status="finalized", **paid))
        note = self.run_job(FakeReader(fills=[fill("b", "C")]), c)
        l1, l2 = self.store.legs["L1"], self.store.legs["L2"]
        self.assertEqual((l1["result"], l1.get("final"), l1.get("at")), (None, None, None))
        self.assertEqual((l2["result"], l2["final"], l2["at"]), ("no", "8", datetime(2026, 12, 28, 4, tzinfo=UTC)))
        self.assertIn("legs=2 (1 settled)", note)
        self.assertEqual(self.store.games, {"G1": ""})             # Kalshi names no game: not asked again

    def test_a_leg_with_no_result_yet(self) -> None:
        for m in ({"result": "", "status": "active"}, {"result": "", "status": "finalized", "expiration_value": "Cancelled"}, {}):
            self.assertEqual([aj._leg("L", m)[k] for k in ("result", "final", "at")], [None, None, None])
        words = {"title": "Sam Carter: 4+ assists", "yes_sub_title": "Sam Carter: 4+"}
        self.assertEqual(aj._leg("L", words)["title"], "Sam Carter: 4+ assists")
        scalar = aj._leg("L", {"result": "scalar", "status": "finalized", "expiration_value": "", "settlement_ts": None})
        self.assertEqual((scalar["result"], scalar["final"], scalar["at"]), ("scalar", None, None))

    def test_a_combo_whose_rule_kalshi_no_longer_states(self) -> None:
        c = FakeClient(markets__T=market("T", "x", mve_collection_ticker="X", mve_selected_legs=[]))
        self.run_job(FakeReader(fills=[fill("a")]), c)
        self.assertEqual((self.store.markets["T"]["combo"], self.store.markets["T"]["misses"]), (True, None))

    def test_a_market_kalshi_no_longer_has(self) -> None:
        c = FakeClient(historical__markets__T=market("T", "Old words"))
        self.run_job(FakeReader(fills=[fill("a"), fill("b", "GONE")]), c)
        self.assertEqual(self.store.markets["T"]["yes_label"], "Old words")
        self.assertEqual((self.store.markets["GONE"]["title"], self.store.markets["GONE"]["yes_label"]), (None, None))

    def test_an_outage_leaves_the_words_for_next_time_and_never_fails_the_read(self) -> None:
        note = self.run_job(FakeReader(fills=[fill("a")]), FakeClient(markets__T=KalshiError("429")))
        self.assertEqual((self.store.markets, self.store.state.status), ({}, "connected"))
        self.assertIn("unnamed=1", note)

    def test_an_answer_that_is_not_markets_names_nothing(self) -> None:
        c = FakeClient()
        with mock.patch.object(c, "get", return_value={"error": "x"}):
            self.assertIn("unnamed=1", self.run_job(FakeReader(fills=[fill("a")]), c))
        self.assertEqual(self.store.markets, {})

    def test_many_bets_take_few_calls(self) -> None:
        c = FakeClient(**{f"markets__T{i}": market(f"T{i}", "x", "G") for i in range(300)})
        note = self.run_job(FakeReader(fills=[fill(f"f{i}", f"T{i}") for i in range(300)]), c)
        self.assertIn("named=300, unnamed=0, legs=300", note)
        self.assertEqual(c.asked.count("/markets"), 6)

    def test_calls_per_run_are_capped(self) -> None:
        c = FakeClient()
        note = self.run_job(FakeReader(fills=[fill(f"f{i}", f"T{i}") for i in range(300)]), c)
        self.assertLessEqual(len(c.asked), aj.MAX_WORD_CALLS + 20)
        self.assertNotIn("unnamed=0", note)                        # the rest wait, never written as nameless


if __name__ == "__main__":
    unittest.main()
