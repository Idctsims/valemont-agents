"""db/110 against the real database: My Bets' rows, readers and access.

Every test runs in one rolled-back transaction, on E2E- tickers or on made-up
tickers that vanish with it. Skips when the database is unreachable or db/110 is
unpasted.
"""

from __future__ import annotations

import json
import secrets
import unittest
from datetime import UTC, datetime, timedelta
from unittest import mock

import psycopg
from psycopg import errors

from core import ledger
from venues.kalshi import account_job as aj

from tests.test_account_job import FakeClient, FakeReader, fill, market, position, settled
from tests_live.test_feed_rank_sql import RankSqlCase, _act_as, _rolled_back

TABLES = ("my_bet_fills", "my_bet_settlements", "my_bet_markets", "my_bets", "kalshi_account_state")


class MyBetsCase(RankSqlCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.my_bets')").fetchone()[0] is None:
                raise unittest.SkipTest("db/110 not pasted")

    def run_job(self, conn: psycopg.Connection, reader: FakeReader, client: FakeClient | None = None) -> str:
        aj._scopes_ok_on, aj._worked_out = None, False
        patches = [mock.patch.object(ledger, n, lambda *a, _f=getattr(ledger, n), **k: _f(*a, **{**k, "conn": conn}))
                   for n in ("my_bets_state", "my_bets_status", "my_bets_save", "my_bets_undescribed", "my_bets_describe",
                             "my_bets_settled")]
        for p in patches:
            p.start()
        try:
            return aj.account_job(reader=reader, client=client or FakeClient(), now=datetime.now(UTC))
        finally:
            for p in patches:
                p.stop()

    def bet(self, conn: psycopg.Connection, ticker: str) -> dict:
        return conn.execute("SELECT to_jsonb(b) FROM my_bets b WHERE ticker = %s", (ticker,)).fetchone()[0]


class TheJobOnRealSql(MyBetsCase):
    def test_open_then_won_then_nothing_new(self) -> None:
        t, i = f"TL-{secrets.token_hex(6).upper()}", secrets.token_hex(8)
        with _rolled_back() as conn:
            self.run_job(conn, FakeReader(fills=[fill(i, t)], positions=[position(t)]),
                         FakeClient(**{f"markets__{t}": market(t, "Lakers", "G"), "events__G": {"event": {"title": "L at S"}}}))
            b = self.bet(conn, t)
            self.assertEqual((b["status"], b["profit"], float(b["at_risk"]), b["check_note"]), ("open", None, 4.17, None))
            self.assertEqual(conn.execute("SELECT title, yes_label, combo FROM my_bet_markets WHERE ticker = %s", (t,)).fetchone(),
                             ("L at S", "Lakers", False))
            note = self.run_job(conn, FakeReader(settlements=[settled(t)]))
            self.assertIn("settled=1 new", note)
            b = self.bet(conn, t)
            self.assertEqual((b["status"], float(b["profit"]), float(b["got_back"])), ("won", 5.83, 10.0))
            again = self.run_job(conn, FakeReader(fills=[fill(i, t)], settlements=[settled(t)]))
            self.assertTrue(again.startswith("trades=0 new, settled=0 new, bets changed=0"), again)
            self.assertIn(t, ledger.my_bets_settled(conn=conn))
            st = ledger.my_bets_state(conn=conn)
            self.assertEqual(st.status, "connected")
            self.assertIsNotNone(st.backfilled_at)
            page = conn.execute("SELECT my_bets_page(false)").fetchone()[0]
            got = [x for d in page["days"] for x in d["bets"] if x["k"] == t]
            self.assertEqual([(x["t"], x["l"], x["pl"], x["st"]) for x in got], [("L at S", "Lakers", 5.83, "won")])

    def test_a_refusal_keeps_what_was_read(self) -> None:
        with _rolled_back() as conn:
            ledger.my_bets_status("refused", "Kalshi key refused (401)", conn=conn)
            st = conn.execute("SELECT my_bets_page(false) -> 'state'").fetchone()[0]
            self.assertEqual((st["s"], st["why"]), ("refused", "Kalshi key refused (401)"))


class TheReaders(MyBetsCase):
    def fixture(self, conn: psycopg.Connection) -> dict:
        # A throwaway marker; the rollback takes it away again.
        conn.execute("INSERT INTO e2e_markers (marker_sha256) VALUES (encode(sha256(convert_to('tl', 'UTF8')), 'hex'))")
        _act_as(conn.cursor(), "authenticated", self.owner)
        self.assertEqual(conn.execute("SELECT add_test_my_bets('tl')").fetchone()[0], 5)
        self.assertEqual(conn.execute("SELECT add_test_my_bets('tl')").fetchone()[0], 5)
        return conn.execute("SELECT my_bets_page(true)").fetchone()[0]

    def test_the_fixture_reads_as_the_page_expects(self) -> None:
        with _rolled_back() as conn:
            p = self.fixture(conn)
            t = p["totals"]["all"]
            self.assertEqual((t["pl"], t["n"], t["won"]), (16.1, 3, 1))
            self.assertEqual((p["risk"], p["checks"], p["uncounted"], p["more"]), (10, 1, 1, False))
            combo = next(b for b in p["open"] if b["k"] == "E2E-COMBO")
            self.assertEqual((combo["miss"], len(combo["legs"]), combo["win"]), (0, 3, 84.5))
            self.assertEqual(combo["legs"][1]["s"], "no")
            unknown = next(b for d in p["days"] for b in d["bets"] if b["k"] == "E2E-COMBO-UNKNOWN")
            self.assertNotIn("miss", unknown)
            bare = next(b for d in p["days"] for b in d["bets"] if b["k"] == "E2E-UNEXPLAINED")
            self.assertNotIn("pl", bare)
            self.assertNotIn("E2E-", json.dumps(conn.execute("SELECT my_bets_page(false)").fetchone()[0]))
            self.assertNotIn("E2E-", json.dumps(conn.execute("SELECT ctx_my_bets()").fetchone()[0]))

    def test_a_bet_from_a_ticket_names_it(self) -> None:
        with _rolled_back() as conn:
            row = conn.execute(
                "SELECT l.commitment_id, l.combo_market_ticker, c.payload ->> 'tier' FROM kalshi_combo_links l "
                "JOIN commitments c ON c.id = l.commitment_id WHERE l.status = 'answered' "
                "ORDER BY l.created_at DESC, l.id DESC LIMIT 1").fetchone()
            if row is None:
                self.skipTest("no answered combo link")
            cid, combo, tier = row
            conn.execute("INSERT INTO my_bets (ticker, side, status, contracts, avg_price, staked, fees, got_back, "
                         "realised, at_risk, to_win, opened_at) VALUES (%s, 'yes', 'open', 1, .5, .5, 0, 0, 0, .5, 1, now()) "
                         "ON CONFLICT (ticker) DO NOTHING", (combo,))
            j = conn.execute("SELECT my_bet_json(b) FROM my_bets b WHERE ticker = %s", (combo,)).fetchone()[0]
            self.assertEqual((j["ticket"]["id"], j["ticket"]["tier"]), (cid, tier))
            self.assertEqual(conn.execute("SELECT my_bets_placed(%s::bigint[])", ([cid, -1],)).fetchall(), [(cid,)])


class Access(MyBetsCase):
    def test_who_can_do_what(self) -> None:
        with _rolled_back() as conn:
            for t in TABLES:
                got = conn.execute(
                    "SELECT has_table_privilege('anon', %(t)s, 'SELECT'), has_table_privilege('authenticated', %(t)s, 'SELECT'), "
                    "has_table_privilege('authenticated', %(t)s, 'INSERT, UPDATE, DELETE, TRUNCATE'), "
                    "has_table_privilege('valemont_readonly', %(t)s, 'SELECT'), "
                    "(SELECT relrowsecurity FROM pg_class WHERE oid = %(t)s::regclass)", {"t": f"public.{t}"}).fetchone()
                self.assertEqual(got, (False, True, False, True, True), t)
            for f in ("my_bets_page(boolean, integer)", "my_bets_placed(bigint[])", "ctx_my_bets()", "my_bets_totals(boolean)"):
                got = conn.execute("SELECT has_function_privilege('anon', %(f)s, 'EXECUTE'), "
                                   "has_function_privilege('authenticated', %(f)s, 'EXECUTE'), "
                                   "has_function_privilege('valemont_readonly', %(f)s, 'EXECUTE')", {"f": f"public.{f}"}).fetchone()
                self.assertEqual(got, (False, True, True), f)

    def test_a_stranger_sees_nothing(self) -> None:
        with _rolled_back() as conn:
            conn.execute("INSERT INTO my_bets (ticker, status, contracts, staked, fees, got_back, realised, at_risk, to_win) "
                         "VALUES ('TL-STRANGER', 'open', 1, 1, 0, 0, 0, 1, 1)")
            _act_as(conn.cursor(), "authenticated", "00000000-0000-4000-8000-000000000001")
            conn.execute("SET LOCAL ROLE authenticated")
            self.assertEqual(conn.execute("SELECT count(*) FROM my_bets").fetchone()[0], 0)
            with self.assertRaises(errors.InsufficientPrivilege):
                conn.execute("INSERT INTO my_bets (ticker) VALUES ('X')")

    def test_the_reader_is_quick(self) -> None:
        with _rolled_back() as conn:
            conn.execute("INSERT INTO my_bets (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, "
                         "profit, at_risk, to_win, opened_at, closed_at) SELECT 'TL-Q' || i, 'yes', 'won', 1, .5, .5, 0, 1, .5, "
                         ".5, 0, 0, now(), now() - i * interval '1 hour' FROM generate_series(1, 2000) i")
            best = timedelta.max
            for _ in range(3):
                t0 = datetime.now()
                conn.execute("SELECT my_bets_page(false)").fetchone()
                best = min(best, datetime.now() - t0)
            self.assertLess(best, timedelta(seconds=1))


if __name__ == "__main__":
    unittest.main()
