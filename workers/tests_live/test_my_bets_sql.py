"""db/110 and db/111 against the real database: My Bets' rows, readers and access.

Every test runs in one rolled-back transaction, on E2E- tickers or on made-up
tickers that vanish with it. Skips when the database is unreachable or either is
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
from venues.kalshi import account_job as aj, live_job as lj

from tests.test_account_job import FakeClient, FakeReader, fill, market, position, settled
from tests_live.test_feed_rank_sql import RankSqlCase, _act_as, _rolled_back

TABLES = ("my_bet_fills", "my_bet_settlements", "my_bet_markets", "my_bets", "kalshi_account_state", "my_bet_legs")
LIVE_TABLES = ("my_bet_now", "my_bet_line", "my_bet_moments")


class MyBetsCase(RankSqlCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.my_bets')").fetchone()[0] is None:
                raise unittest.SkipTest("db/110 not pasted")
            if conn.execute("SELECT to_regclass('public.my_bet_legs')").fetchone()[0] is None:
                raise unittest.SkipTest("db/111 not pasted")

    def run_job(self, conn: psycopg.Connection, reader: FakeReader, client: FakeClient | None = None) -> str:
        aj._scopes_ok_on, aj._worked_out = None, False
        patches = [mock.patch.object(ledger, n, lambda *a, _f=getattr(ledger, n), **k: _f(*a, **{**k, "conn": conn}))
                   for n in ("my_bets_state", "my_bets_status", "my_bets_save", "my_bets_undescribed", "my_bets_describe",
                             "my_bets_settled", "my_bet_legs_due", "my_bet_legs_save", "my_bet_games_due", "my_bet_game_save")]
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
            g = f"TLG-{i.upper()}"
            self.run_job(conn, FakeReader(fills=[fill(i, t)], positions=[position(t)]),
                         FakeClient(**{f"markets__{t}": market(t, "Lakers", g), f"events__{g}": {"event": {"title": "L at S"}}}))
            b = self.bet(conn, t)
            self.assertEqual((b["status"], b["profit"], float(b["at_risk"]), b["check_note"]), ("open", None, 4.17, None))
            self.assertEqual(conn.execute("SELECT title, yes_label, combo FROM my_bet_markets WHERE ticker = %s", (t,)).fetchone(),
                             ("Lakers?", "Lakers", False))
            leg = conn.execute("SELECT my_bet_detail(%s) #> '{legs,0}'", (t,)).fetchone()[0]
            self.assertEqual((leg["label"], leg["gt"], leg["side"], "res" in leg), ("Lakers?", "L at S", "yes", False))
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
            self.assertEqual([(x["t"], x["l"], x["pl"], x["st"]) for x in got], [("Lakers?", "Lakers", 5.83, "won")])
            # Paid: the leg has its result, for good.
            over = market(t, "Lakers", g, status="finalized", result="yes", expiration_value="101-99", settlement_ts="2026-12-28T04:00:00Z")
            conn.execute("UPDATE my_bet_legs SET asked_at = NULL WHERE ticker = %s", (t,))
            self.run_job(conn, FakeReader(), FakeClient(**{f"markets__{t}": over}))
            leg = conn.execute("SELECT my_bet_detail(%s) #> '{legs,0}'", (t,)).fetchone()[0]
            self.assertEqual((leg["res"], leg["final"], leg["at"]), (1, "101-99", 1798430400))
            ledger.my_bet_legs_save([{"ticker": t, "title": None, "event": None, "result": "no", "final": None, "at": None}], conn=conn)
            self.assertEqual(conn.execute("SELECT result FROM my_bet_legs WHERE ticker = %s", (t,)).fetchone()[0], "yes")
            self.assertNotIn(t, ledger.my_bet_legs_due(5000, conn=conn))
            home = conn.execute("SELECT my_bets_home(false, 'won', 1)").fetchone()[0]
            self.assertIn(t, [b["k"] for d in home["days"] for b in d["bets"]])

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

    def test_the_new_page_reads_the_fixture(self) -> None:
        with _rolled_back() as conn:
            self.fixture(conn)
            for _ in range(2):
                self.assertEqual(conn.execute("SELECT add_test_my_bet_legs('tl')").fetchone()[0], 5)
            p = conn.execute("SELECT my_bets_home(true)").fetchone()[0]
            self.assertEqual((p["totals"]["all"]["pl"], p["risk"], p["checks"], p["uncounted"], p["more"]), (16.1, 10, 1, 1, False))
            self.assertEqual(p["counts"]["all"], sum(len(d["bets"]) for d in p["days"]))
            combo = next(o for o in p["open"] if o["bet"]["k"] == "E2E-COMBO")
            self.assertEqual([leg.get("res") for leg in combo["legs"]], [0, None, None])
            self.assertEqual(combo["legs"][2]["label"], "Test Player: 25+ points")
            real = json.dumps(conn.execute("SELECT my_bets_home(false)").fetchone()[0])
            self.assertNotIn("E2E-", real)
            self.assertIsNone(conn.execute("SELECT my_bet_detail('E2E-COMBO', false)").fetchone()[0])

    def test_the_new_page_adds_up_against_the_rows(self) -> None:
        with _rolled_back() as conn:
            p = conn.execute("SELECT my_bets_home(false, 'all', 5000)").fetchone()[0]
            pl, n = conn.execute("SELECT round(coalesce(sum(profit), 0), 2), count(*) FROM my_bets "
                                 "WHERE NOT is_test AND status <> 'open' AND profit IS NOT NULL").fetchone()
            total = p["totals"]["all"]
            self.assertTrue(total["n"] == n and round(total["pl"], 2) == float(pl), "the total is not the rows' sum")
            self.assertAlmostEqual(sum(c["pl"] for c in p["curve"]), float(pl), delta=0.02)
            self.assertEqual(sum(len(d["bets"]) for d in p["days"]), p["counts"]["all"])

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


class Live112(MyBetsCase):
    """What the open bets are worth right now (db/112): the job's own SQL, and what the page reads."""

    def setUp(self) -> None:
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.my_bet_now')").fetchone()[0] is None:
                self.skipTest("db/112 not pasted")

    def open_bet(self, conn: psycopg.Connection) -> tuple[str, str, str]:
        i = secrets.token_hex(5).upper()
        t, a, b = f"TLL-{i}", f"TLL-{i}-A", f"TLL-{i}-B"
        conn.execute("INSERT INTO my_bet_markets (ticker, combo, legs, misses_allowed) VALUES (%s, true, %s, 0)",
                     (t, json.dumps([{"m": a, "e": "TLG", "s": "yes"}, {"m": b, "e": "TLG", "s": "no"}])))
        conn.execute("INSERT INTO my_bets (ticker, side, status, contracts, staked, fees, got_back, realised, at_risk, to_win) "
                     "VALUES (%s, 'yes', 'open', 100, 10, 0, 0, 0, 10, 100)", (t,))
        return t, a, b

    def test_the_job_on_real_sql(self) -> None:
        class Public:
            m: dict = {}

            def get(self, path: str, **q: object) -> dict:
                return {"markets": [self.m[t] for t in str(q["tickers"]).split(",") if t in self.m]}

        def quote(t: str, mid: float) -> dict:
            return {"ticker": t, "status": "active", "result": "", "yes_bid_dollars": str(mid - .01), "yes_ask_dollars": str(mid + .01)}

        with _rolled_back() as conn:
            v0 = ledger.my_bets_live_version(conn=conn)
            t, a, b = self.open_bet(conn)
            self.assertNotEqual(ledger.my_bets_live_version(conn=conn), v0)
            mine = [r for r in ledger.my_bets_live_open(conn=conn) if r[0] == t]        # the real bets are left alone
            self.assertEqual([r[:3] for r in mine], [(t, "yes", 100)])
            names = ("my_bets_live_version", "my_bets_live_last", "my_bets_live_save", "combo_legs")
            patches = [mock.patch.object(ledger, "my_bets_live_open", lambda **_: mine)]
            patches += [mock.patch.object(lj.bet_alerts, "run", lambda *_: "alerts=0")]          # never a push from a test
            patches += [mock.patch.object(ledger, n, lambda *x, _f=getattr(ledger, n), **k: _f(*x, **{**k, "conn": conn})) for n in names]
            for p in patches:
                p.start()
                self.addCleanup(p.stop)
            kalshi, now = Public(), datetime.now(UTC)
            kalshi.m = {a: quote(a, .5), b: quote(b, .4)}
            state = lj.State()
            lj.live_job(client=kalshi, now=now, state=state)
            kalshi.m[a] = {"ticker": a, "status": "finalized", "result": "yes"}
            for i in (1, 2):
                lj.live_job(client=kalshi, now=now + timedelta(minutes=i), state=state)
            live = conn.execute("SELECT my_bets_live(false)").fetchone()[0]
            self.assertEqual({k: live["bets"][t][k] for k in ("c", "w", "l")}, {"c": .6, "w": 60, "l": {f"{a}:yes": 1, f"{b}:no": .6}})
            self.assertEqual([(x["k"], x["d"], x["p"]) for x in live["night"] if x["m"] == a], [("in", 30, 1)])
            self.assertEqual([p[1] for p in conn.execute("SELECT my_bet_worth(%s)", (t,)).fetchone()[0]], [30, 60])
            # A worker that starts again reads its own last prices, and says nothing twice.
            lj.live_job(client=kalshi, now=now + timedelta(minutes=3), state=lj.State())
            self.assertEqual(len(conn.execute("SELECT my_bet_worth(%s)", (t,)).fetchone()[0]), 2)
            self.assertEqual(len([x for x in conn.execute("SELECT my_bets_live(false)").fetchone()[0]["night"] if x["m"] == a]), 1)

    def test_old_points_go_and_new_ones_stay(self) -> None:
        with _rolled_back() as conn:
            t, *_ = self.open_bet(conn)
            conn.execute("ALTER TABLE my_bet_line DISABLE TRIGGER USER")
            conn.execute("DELETE FROM my_bet_line")
            conn.execute("INSERT INTO my_bet_line (ticker, at, chance, worth) VALUES (%(t)s, now() - interval '91 days', .1, 1), "
                         "(%(t)s, now() - interval '89 days', .1, 2)", {"t": t})
            row = {"ticker": t, "chance": .1, "worth": 3, "pays": None, "legs": {}}
            ledger.my_bets_live_save([row], [row], [], conn=conn)
            self.assertEqual([p[1] for p in conn.execute("SELECT my_bet_worth(%s)", (t,)).fetchone()[0]], [2, 3])

    def test_the_fixture_is_priced_and_never_beside_a_real_bet(self) -> None:
        with _rolled_back() as conn:
            conn.execute("INSERT INTO e2e_markers (marker_sha256) VALUES (encode(sha256(convert_to('tl', 'UTF8')), 'hex'))")
            _act_as(conn.cursor(), "authenticated", self.owner)
            for _ in range(2):
                self.assertEqual(conn.execute("SELECT add_test_my_bets_live('tl')").fetchone()[0], 5)
            live = conn.execute("SELECT my_bets_live(true)").fetchone()[0]
            self.assertEqual((live["bets"]["E2E-LIVE"]["w"], live["bets"]["E2E-LIVE"]["x"]), (23.66, 21.1))
            self.assertEqual([(x["m"], x["t"], x["d"]) for x in live["night"]][:1], [("E2E-V2", "Test Guard: 25+ points", 9.28)])
            self.assertEqual(len(conn.execute("SELECT my_bet_worth('E2E-LIVE', true)").fetchone()[0]) % 4, 0)
            self.assertNotIn("E2E-", json.dumps(conn.execute("SELECT my_bets_live(false)").fetchone()[0]))
            home = conn.execute("SELECT my_bets_home(true)").fetchone()[0]
            d = next(o for o in home["open"] if o["bet"]["k"] == "E2E-LIVE")
            self.assertEqual([leg.get("res") for leg in d["legs"]], [1, None, None])

    def test_who_can_do_what(self) -> None:
        with _rolled_back() as conn:
            for t in LIVE_TABLES:
                got = conn.execute(
                    "SELECT has_table_privilege('anon', %(t)s, 'SELECT'), has_table_privilege('authenticated', %(t)s, 'SELECT'), "
                    "has_table_privilege('authenticated', %(t)s, 'INSERT, UPDATE, DELETE, TRUNCATE'), "
                    "has_table_privilege('valemont_readonly', %(t)s, 'SELECT'), "
                    "(SELECT relrowsecurity FROM pg_class WHERE oid = %(t)s::regclass)", {"t": f"public.{t}"}).fetchone()
                self.assertEqual(got, (False, True, False, True, True), t)
            for f, want in (("my_bets_live(boolean)", (False, True, True)), ("my_bet_worth(text, boolean)", (False, True, True)),
                            ("add_test_my_bets_live(text)", (False, True))):
                roles = ("anon", "authenticated", "valemont_readonly")[:len(want)]
                got = tuple(conn.execute("SELECT has_function_privilege(%s, %s, 'EXECUTE')", (r, f"public.{f}")).fetchone()[0] for r in roles)
                self.assertEqual(got, want, f)


class Alerts113(MyBetsCase):
    """Cash-out alerts (db/113): the worker's SQL and the owner's one setting. Nothing is pushed."""

    def setUp(self) -> None:
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.my_bet_alerts')").fetchone()[0] is None:
                self.skipTest("db/113 not pasted")

    def test_what_was_said_is_read_back(self) -> None:
        def row(t: str, kind: str, step: float | None, offer: float | None, nid: int) -> dict:
            return {"ticker": t, "kind": kind, "step": step, "chance": .3, "worth": 6, "offer": offer, "staked": 1, "notification": nid}
        t, u = (f"TLA-{secrets.token_hex(5).upper()}" for _ in range(2))
        with _rolled_back() as conn:
            before = ledger.bet_alert_state([t, u], conn=conn)
            self.assertEqual(before.said, {})
            self.assertIn(before.first_step, (0, 2, 3, 5))
            # One push that passed a step and found an offer is one alert of the night's.
            ledger.bet_alert_save([row(t, "worth", 6, 5.5, -1), row(t, "offer", None, 5.5, -1)], conn=conn)
            ledger.bet_alert_save([row(t, "worth", 6, None, -2), row(u, "worth", 3, 1, -3)], conn=conn)
            st = ledger.bet_alert_state([t, u], conn=conn)
            self.assertEqual(st.said, {t: (6.0, 5.5), u: (3.0, 0.0)})
            self.assertEqual(st.tonight, before.tonight + 2)
            conn.execute("UPDATE my_bet_alert_settings SET first_step = 5 WHERE NOT is_test")
            self.assertEqual(ledger.bet_alert_state([], conn=conn), ledger.BetAlertState(5, st.tonight, {}))

    def test_a_leg_finds_its_game(self) -> None:
        with _rolled_back() as conn:
            se = conn.execute("SELECT kalshi_event_ticker, espn_id, league FROM sports_events WHERE kind = 'game' AND NOT is_test "
                              "AND league = 'nba' AND kalshi_event_ticker IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()
            t = f"TLA-{secrets.token_hex(5).upper()}"
            event = None if se is None else f"KXNBAPTS-{se[0].split('-')[1]}"
            conn.execute("INSERT INTO my_bet_legs (ticker, event_ticker, title) VALUES (%s, %s, 'P One: 6+ assists'), (%s, NULL, NULL)",
                         (t, event, t + "-X"))
            got = ledger.bet_alert_legs([t, t + "-X", "TLA-NONE"], conn=conn)
            self.assertEqual(sorted(got), [t, t + "-X"])
            self.assertEqual(got[t + "-X"], ledger.AlertLeg(None, None, None, False))
            if se is not None:
                self.assertEqual((got[t].title, got[t].espn_id, got[t].path), ("P One: 6+ assists", se[1], "basketball/nba"))

    def test_the_owner_changes_the_setting_and_nothing_else(self) -> None:
        with _rolled_back() as conn:
            _act_as(conn.cursor(), "authenticated", self.owner)
            conn.execute("SET LOCAL ROLE authenticated")
            self.assertEqual(conn.execute("UPDATE my_bet_alert_settings SET first_step = 2 WHERE is_test").rowcount, 1)
            for sql in ("UPDATE my_bet_alert_settings SET is_test = true", "DELETE FROM my_bet_alert_settings",
                        "INSERT INTO my_bet_alerts (ticker, kind, step, chance, worth, staked) VALUES ('X', 'worth', 3, .1, 1, 1)"):
                with self.subTest(sql), self.assertRaises(errors.InsufficientPrivilege), conn.transaction():
                    conn.execute(sql)
        with _rolled_back() as conn:
            _act_as(conn.cursor(), "authenticated", "00000000-0000-4000-8000-000000000001")
            conn.execute("SET LOCAL ROLE authenticated")
            self.assertEqual(conn.execute("SELECT count(*) FROM my_bet_alert_settings").fetchone()[0], 0)
            self.assertEqual(conn.execute("UPDATE my_bet_alert_settings SET first_step = 2").rowcount, 0)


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
            for f in ("my_bets_page(boolean, integer)", "my_bets_placed(bigint[])", "ctx_my_bets()", "my_bets_totals(boolean)",
                      "my_bets_home(boolean, text, integer)", "my_bet_detail(text, boolean)"):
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
            conn.execute("INSERT INTO my_bet_legs (ticker) SELECT 'TL-L' || i FROM generate_series(1, 200) i")
            conn.execute("INSERT INTO my_bet_markets (ticker, combo, legs) SELECT 'TL-Q' || i, true, (SELECT jsonb_agg("
                         "jsonb_build_object('m', 'TL-L' || (1 + (i * j) % 200), 's', 'yes')) FROM generate_series(1, 10) j) "
                         "FROM generate_series(1, 2000) i")
            conn.execute("ANALYZE my_bets, my_bet_markets, my_bet_legs")
            for read in ("my_bets_page(false)", "my_bets_home(false)"):
                best = timedelta.max
                for _ in range(3):
                    t0 = datetime.now()
                    conn.execute(f"SELECT {read}").fetchone()
                    best = min(best, datetime.now() - t0)
                self.assertLess(best, timedelta(seconds=1), read)


if __name__ == "__main__":
    unittest.main()
