"""db/104 against the real database: Kalshi combo links, the signed-call record
and the owner's "placed on Kalshi" marks.

Every test runs inside ONE transaction that is always rolled back (the
production job_queue poller never sees its rows) and writes only TEST rows: a
run and commitments of the test parlay agent `_e2e_parlays` (db/091) and of
`_test` (db/006, not a parlay). Skips when the database is unreachable or
db/104 is unpasted.
"""

from __future__ import annotations

import json
import unittest
from unittest import mock

import psycopg
from psycopg import errors

from consensus import combo_link_job
from core import ledger

from tests_live.test_feed_rank_sql import RankSqlCase, _rolled_back

CALL_PATH = "/trade-api/v2/multivariate_event_collections/KXMVETEST"


class ComboLinkSqlCase(RankSqlCase):
    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT to_regclass('public.kalshi_combo_links')").fetchone()[0] is None:
                raise unittest.SkipTest("db/104 not pasted")

    # -- fixtures -------------------------------------------------------------

    def ticket(self, conn: psycopg.Connection, *, slug: str = "_e2e_parlays", started: bool = False,
               legs: list[dict[str, str]] | None = None) -> int:
        """A commitment of `slug` whose first kickoff is in 3 h (or already passed, when started: 1 ms after
        the commit, then a 10 ms wait; the commitments CHECK puts the close after the commit)."""
        agent = conn.execute("SELECT id FROM agents WHERE slug = %s", (slug,)).fetchone()[0]
        run = conn.execute("INSERT INTO runs (agent_id, notes) VALUES (%s, 'tests_live db/104') RETURNING id",
                           (agent,)).fetchone()[0]
        close = "now() + interval '1 millisecond'" if started else "now() + interval '3 hours'"
        cid = int(conn.execute(
            "INSERT INTO commitments (agent_id, run_id, kind, thesis, payload, resolves_after, closes_at) "
            f"VALUES (%s, %s, 'event_contract', 'tests_live db/104', %s::jsonb, now() + interval '1 day', {close}) "
            "RETURNING id", (agent, run, json.dumps({"legs": legs} if legs else {}))).fetchone()[0])
        if started:
            conn.execute("SELECT pg_sleep(0.01)")
        return cid

    def as_owner(self, conn: psycopg.Connection) -> None:
        conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(self.owner),))

    def link(self, conn: psycopg.Connection, commitment: int, **cols: object) -> int:
        self.as_owner(conn)
        names = ["commitment_id", *cols]
        marks = ", ".join(["%s"] * len(names))
        return int(conn.execute(f"INSERT INTO kalshi_combo_links ({', '.join(names)}) VALUES ({marks}) RETURNING id",
                                (commitment, *cols.values())).fetchone()[0])

    def settle(self, conn: psycopg.Connection, link: int, status: str = "failed", reason: str = "x") -> None:
        conn.execute("UPDATE kalshi_combo_links SET status = %s, reason = %s WHERE id = %s", (status, reason, link))

    def refused(self, conn: psycopg.Connection, sql: str, params: tuple, error: type[Exception]) -> Exception:
        with self.assertRaises(error) as ctx, conn.transaction():
            conn.execute(sql, params)
        return ctx.exception


class Links(ComboLinkSqlCase):
    def test_insert_is_forced_queued_and_queues_one_job(self) -> None:
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn), status="answered", url="https://kalshi.com/markets/a/a/a")
            status, url, settled = conn.execute(
                "SELECT status, url, settled_at FROM kalshi_combo_links WHERE id = %s", (lid,)).fetchone()
            self.assertEqual((status, url, settled), ("queued", None, None))
            jobs = conn.execute("SELECT count(*) FROM job_queue WHERE kind = 'kalshi_combo_link' "
                                "AND (payload ->> 'link_id')::bigint = %s", (lid,)).fetchone()[0]
            self.assertEqual(jobs, 1)

    def test_one_open_or_answered_row_per_commitment(self) -> None:
        with _rolled_back() as conn:
            c = self.ticket(conn)
            first = self.link(conn, c)
            self.refused(conn, "INSERT INTO kalshi_combo_links (commitment_id) VALUES (%s)", (c,), errors.UniqueViolation)
            self.settle(conn, first)
            self.assertGreater(self.link(conn, c), first)

    def test_only_parlay_commitments(self) -> None:
        with _rolled_back() as conn:
            c = self.ticket(conn, slug="_test")
            self.as_owner(conn)
            exc = self.refused(conn, "INSERT INTO kalshi_combo_links (commitment_id) VALUES (%s)", (c,),
                               errors.RaiseException)
            self.assertIn("kalshi_combo_links: not a parlay ticket", str(exc))

    def test_is_test_comes_from_the_agent(self) -> None:
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn), is_test=False)
            self.assertTrue(conn.execute("SELECT is_test FROM kalshi_combo_links WHERE id = %s", (lid,)).fetchone()[0])

    def test_settles_once(self) -> None:
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn))
            self.refused(conn, "UPDATE kalshi_combo_links SET status = 'answered' WHERE id = %s", (lid,),
                         errors.CheckViolation)
            self.refused(conn, "UPDATE kalshi_combo_links SET status = 'refused' WHERE id = %s", (lid,),
                         errors.CheckViolation)
            other = self.ticket(conn)
            exc = self.refused(conn, "UPDATE kalshi_combo_links SET commitment_id = %s, status = 'failed', reason = 'x' "
                               "WHERE id = %s", (other, lid), errors.RaiseException)
            self.assertIn("ticket and identity never change", str(exc))
            conn.execute(
                "UPDATE kalshi_combo_links SET status = 'answered', http_status = 200, collection_ticker = 'KXMVETEST', "
                "combo_event_ticker = 'KXMVETEST-S1', combo_market_ticker = 'KXMVETEST-S1-M1', "
                "url = 'https://kalshi.com/markets/kxmvetest/kxmvetest/kxmvetest-s1' WHERE id = %s", (lid,))
            self.refused(conn, "UPDATE kalshi_combo_links SET status = 'failed', reason = 'late' WHERE id = %s", (lid,),
                         errors.RaiseException)
            self.refused(conn, "DELETE FROM kalshi_combo_links WHERE id = %s", (lid,), errors.RaiseException)
            self.refused(conn, "TRUNCATE kalshi_combo_links, kalshi_signed_calls", (), errors.RaiseException)

    def test_rate_limit_20_in_10_minutes(self) -> None:
        with _rolled_back() as conn:
            c = self.ticket(conn)
            self.as_owner(conn)
            recent = conn.execute("SELECT count(*) FROM kalshi_combo_links WHERE owner_id = %s "
                                  "AND created_at > now() - interval '10 minutes'", (self.owner,)).fetchone()[0]
            for _ in range(max(20 - recent, 0)):
                self.settle(conn, self.link(conn, c))
            exc = self.refused(conn, "INSERT INTO kalshi_combo_links (commitment_id) VALUES (%s)", (c,),
                               errors.RaiseException)
            self.assertIn("at most 20 in 10 minutes; the next one frees up at", str(exc))


class SignedCalls(ComboLinkSqlCase):
    def test_signed_calls_append_only_and_path_checked(self) -> None:
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn))
            insert = "INSERT INTO kalshi_signed_calls (link_id, method, path) VALUES (%s, %s, %s)"
            self.refused(conn, insert, (lid, "GET", CALL_PATH), errors.CheckViolation)
            self.refused(conn, insert, (lid, "POST", "/trade-api/v2/portfolio/orders"), errors.CheckViolation)
            cid = conn.execute(insert + " RETURNING id", (lid, "POST", CALL_PATH)).fetchone()[0]
            self.assertEqual(conn.execute("SELECT path, is_test FROM kalshi_signed_calls WHERE id = %s",
                                          (cid,)).fetchone(), (CALL_PATH, True))
            self.refused(conn, "UPDATE kalshi_signed_calls SET path = path WHERE id = %s", (cid,), errors.RaiseException)
            self.refused(conn, "DELETE FROM kalshi_signed_calls WHERE id = %s", (cid,), errors.RaiseException)
            self.refused(conn, "TRUNCATE kalshi_signed_calls", (), errors.RaiseException)
            self.settle(conn, lid)
            self.refused(conn, insert, (lid, "POST", CALL_PATH), errors.RaiseException)


class Placements(ComboLinkSqlCase):
    INSERT = "INSERT INTO parlay_placements (commitment_id, placed, stake, payout) VALUES (%s, %s, %s, %s)"

    def test_placements(self) -> None:
        with _rolled_back() as conn:
            c = self.ticket(conn)
            self.as_owner(conn)
            pid = conn.execute(
                "INSERT INTO parlay_placements (commitment_id, placed, stake, payout, after_start, is_test) "
                "VALUES (%s, true, 5, 40, true, false) RETURNING id", (c,)).fetchone()[0]
            self.assertEqual(conn.execute(
                "SELECT mode, is_test, after_start, stake::text, payout::text FROM parlay_placements WHERE id = %s",
                (pid,)).fetchone(), ("live", True, False, "5.00", "40.00"))
            for bad in ((c, True, "0", "40"), (c, True, "10000.01", None), (c, True, "5", "5"), (c, False, "5", None)):
                with self.subTest(bad=bad):
                    self.refused(conn, self.INSERT, bad, errors.CheckViolation)
            undo = conn.execute(self.INSERT + " RETURNING placed", (c, False, None, None)).fetchone()[0]
            self.assertFalse(undo)
            self.refused(conn, "UPDATE parlay_placements SET stake = 6 WHERE id = %s", (pid,), errors.RaiseException)
            self.refused(conn, "DELETE FROM parlay_placements WHERE id = %s", (pid,), errors.RaiseException)
            self.refused(conn, "TRUNCATE parlay_placements", (), errors.RaiseException)

    def test_a_mark_at_or_after_the_first_kickoff_is_after_start(self) -> None:
        with _rolled_back() as conn:
            c = self.ticket(conn, started=True)
            self.as_owner(conn)
            pid = conn.execute("INSERT INTO parlay_placements (commitment_id, placed, after_start) "
                               "VALUES (%s, true, false) RETURNING id", (c,)).fetchone()[0]
            self.assertTrue(conn.execute("SELECT after_start FROM parlay_placements WHERE id = %s",
                                         (pid,)).fetchone()[0])

    def test_not_a_parlay(self) -> None:
        with _rolled_back() as conn:
            c = self.ticket(conn, slug="_test")
            self.as_owner(conn)
            exc = self.refused(conn, self.INSERT, (c, True, None, None), errors.RaiseException)
            self.assertIn("parlay_placements: not a parlay ticket", str(exc))


LEGS = [{"market_ticker": "KXTGAME-26DEC03AAABBB-AAA", "event_ticker": "KXTGAME-26DEC03AAABBB", "side": "yes",
         "game_ticker": "26DEC03AAABBB"},
        {"market_ticker": "KXTPTS-26DEC03CCCDDD-X25", "event_ticker": "KXTPTS-26DEC03CCCDDD", "side": "no"}]


class Worker(ComboLinkSqlCase):
    """consensus/combo_link_job.py and its ledger SQL, on the real schema."""

    def test_a_test_ticket_is_refused_and_never_signs(self) -> None:
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn, legs=LEGS))
            req = ledger.combo_link_request(lid, conn=conn)
            self.assertEqual((req.status, req.is_test), ("queued", True))
            self.assertEqual(req.legs, [{k: l[k] for k in ("market_ticker", "event_ticker", "side")} for l in LEGS])
            never = mock.Mock(side_effect=AssertionError("Kalshi touched for a test ticket"))
            run = combo_link_job.link_job({"link_id": lid}, signer_factory=never, client=never, conn=conn)
            self.assertEqual((run.outcome, run.reason), ("refused", "test ticket: Kalshi is not called"))
            row = conn.execute("SELECT status, reason, settled_at IS NOT NULL FROM kalshi_combo_links WHERE id = %s",
                               (lid,)).fetchone()
            self.assertEqual(row, ("refused", "test ticket: Kalshi is not called", True))
            calls = conn.execute("SELECT count(*) FROM kalshi_signed_calls WHERE link_id = %s", (lid,)).fetchone()[0]
            self.assertEqual(calls, 0)
            # A retry finds it settled and does nothing.
            self.assertEqual(combo_link_job.link_job({"link_id": lid}, signer_factory=never, conn=conn).outcome,
                             "skipped")
            self.assertFalse(ledger.combo_link_settle(lid, "failed", "again", conn=conn))

    def test_the_record_and_answer_sql(self) -> None:
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn, legs=LEGS))
            ledger.combo_link_record_call(lid, "POST", CALL_PATH, False, conn=conn)
            method, path, is_test = conn.execute(
                "SELECT method, path, is_test FROM kalshi_signed_calls WHERE link_id = %s", (lid,)).fetchone()
            self.assertEqual((method, path, is_test), ("POST", CALL_PATH, True))
            self.assertEqual(ledger.combo_link_calls(lid, conn=conn), 1)
            # db/105: one signed call per link, ever (a retry or a second worker cannot sign again).
            with self.assertRaises(errors.UniqueViolation), conn.transaction():
                ledger.combo_link_record_call(lid, "POST", CALL_PATH, False, conn=conn)
            with self.assertRaises(RuntimeError):  # a test link never reaches a signed call through the worker
                ledger.combo_link_record_call(lid, "POST", CALL_PATH, True, conn=conn)
            ledger.combo_link_answer(lid, collection="KXMVETEST-R", event="KXMVETEST-S1", market="KXMVETEST-S1-M1",
                                     url="https://kalshi.com/markets/kxmvetest/kxmvetest/kxmvetest-s1",
                                     http_status=200, conn=conn)
            row = conn.execute("SELECT status, collection_ticker, url, http_status FROM kalshi_combo_links "
                               "WHERE id = %s", (lid,)).fetchone()
            self.assertEqual(row, ("answered", "KXMVETEST-R",
                                   "https://kalshi.com/markets/kxmvetest/kxmvetest/kxmvetest-s1", 200))
            with self.assertRaises(RuntimeError):  # once
                ledger.combo_link_answer(lid, collection="KXMVETEST-R", event="E", market="M",
                                         url="https://kalshi.com/markets/a/a/a", http_status=200, conn=conn)


    def test_a_stranded_link_is_requeued_once(self) -> None:
        """A queued link whose job died (Dec 3: the old worker had no handler) gets one new job; nothing else does."""
        with _rolled_back() as conn:
            lid = self.link(conn, self.ticket(conn, legs=LEGS))
            jobs = "SELECT count(*) FROM job_queue WHERE kind = 'kalshi_combo_link' AND (payload ->> 'link_id')::bigint = %s"
            self.assertIsNone(ledger.combo_link_requeue(lid, conn=conn))  # its own job is still queued
            conn.execute("UPDATE job_queue SET status = 'failed', finished_at = now(), last_error = 'no handler' "
                         "WHERE kind = 'kalshi_combo_link' AND (payload ->> 'link_id')::bigint = %s", (lid,))
            self.assertIsNotNone(ledger.combo_link_requeue(lid, conn=conn))
            self.assertIsNone(ledger.combo_link_requeue(lid, conn=conn))  # once: the new one is pending
            self.assertEqual(conn.execute(jobs, (lid,)).fetchone()[0], 2)
            self.settle(conn, lid)
            conn.execute("UPDATE job_queue SET status = 'failed', finished_at = now(), last_error = 'x' "
                         "WHERE kind = 'kalshi_combo_link' AND (payload ->> 'link_id')::bigint = %s "
                         "AND status = 'queued'", (lid,))
            self.assertIsNone(ledger.combo_link_requeue(lid, conn=conn))  # settled: never again


PAYOUT_TICKETS = [
    {"k": 2, "legs": [{"m": LEGS[0]["market_ticker"], "e": LEGS[0]["event_ticker"], "side": "yes"},
                      {"m": LEGS[1]["market_ticker"], "e": LEGS[1]["event_ticker"], "side": "no"}]},
    {"k": 1, "legs": [{"m": "KXTNOWHERE-26DEC03-Z", "side": "yes"}]},
]


class PayoutLinks(ComboLinkSqlCase):
    """db/106: a link on a Bet $X to win $Y ticket, its legs copied from the answer."""

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with _rolled_back() as conn:
            if conn.execute("SELECT 1 FROM information_schema.columns WHERE table_name = 'kalshi_combo_links' "
                            "AND column_name = 'legs'").fetchone() is None:
                raise unittest.SkipTest("db/106 not pasted")

    def payout(self, conn: psycopg.Connection) -> int:
        """A TEST payout request of the owner, answered with PAYOUT_TICKETS (the worker's write, as db/094's)."""
        self.as_owner(conn)
        rid = int(conn.execute("INSERT INTO payout_requests (stake, payout, is_test) VALUES (10, 100, true) "
                               "RETURNING id").fetchone()[0])
        conn.execute("INSERT INTO payout_answers (request_id, tickets, nearest, target_price, candidates, rho_version, "
                     "compute_ms) VALUES (%s, %s::jsonb, false, 0.1, 10, %s, 5)",
                     (rid, json.dumps(PAYOUT_TICKETS), "a" * 64))
        conn.execute("UPDATE payout_requests SET status = 'answered' WHERE id = %s", (rid,))
        return rid

    def payout_link(self, conn: psycopg.Connection, rid: int, ticket: int, **cols: object) -> int:
        self.as_owner(conn)
        names = ["payout_request_id", "payout_ticket", *cols]
        marks = ", ".join(["%s"] * len(names))
        return int(conn.execute(f"INSERT INTO kalshi_combo_links ({', '.join(names)}) VALUES ({marks}) RETURNING id",
                                (rid, ticket, *cols.values())).fetchone()[0])

    def test_the_legs_come_from_the_answer_and_the_worker_reads_them(self) -> None:
        with _rolled_back() as conn:
            rid = self.payout(conn)
            evil = json.dumps([{"market_ticker": "KXEVIL", "event_ticker": "KXEVIL", "side": "yes"}])
            lid = self.payout_link(conn, rid, 0, legs=evil, is_test=False)
            row = conn.execute("SELECT status, is_test, commitment_id, legs FROM kalshi_combo_links WHERE id = %s",
                               (lid,)).fetchone()
            want = [{k: l[k] for k in ("market_ticker", "event_ticker", "side")} for l in LEGS]
            self.assertEqual(row, ("queued", True, None, want))
            jobs = conn.execute("SELECT count(*) FROM job_queue WHERE kind = 'kalshi_combo_link' "
                                "AND (payload ->> 'link_id')::bigint = %s", (lid,)).fetchone()[0]
            self.assertEqual(jobs, 1)
            req = ledger.combo_link_request(lid, conn=conn)
            self.assertEqual((req.status, req.is_test, req.legs), ("queued", True, want))
            # One open link per payout ticket.
            self.refused(conn, "INSERT INTO kalshi_combo_links (payout_request_id, payout_ticket) VALUES (%s, 0)",
                         (rid,), errors.UniqueViolation)
            never = mock.Mock(side_effect=AssertionError("Kalshi touched for a test ticket"))
            run = combo_link_job.link_job({"link_id": lid}, signer_factory=never, client=never, conn=conn)
            self.assertEqual((run.outcome, run.reason), ("refused", "test ticket: Kalshi is not called"))
            self.assertGreater(self.payout_link(conn, rid, 0), lid)  # a settled one frees the ticket

    def test_refusals(self) -> None:
        with _rolled_back() as conn:
            rid = self.payout(conn)
            self.as_owner(conn)
            insert = "INSERT INTO kalshi_combo_links (payout_request_id, payout_ticket) VALUES (%s, %s)"
            exc = self.refused(conn, insert, (rid, 1), errors.RaiseException)
            self.assertIn("kalshi_combo_links: a leg is no longer on the Kalshi board", str(exc))
            for bad in ((rid, 2), (-1, 0)):
                with self.subTest(bad=bad):
                    exc = self.refused(conn, insert, bad, errors.RaiseException)
                    self.assertIn("kalshi_combo_links: not a payout ticket", str(exc))
            c = self.ticket(conn)
            self.refused(conn, "INSERT INTO kalshi_combo_links (commitment_id, payout_request_id, payout_ticket) "
                         "VALUES (%s, %s, 0)", (c, rid), errors.CheckViolation)
            lid = self.payout_link(conn, rid, 0)
            exc = self.refused(conn, "UPDATE kalshi_combo_links SET legs = '[]'::jsonb, status = 'failed', reason = 'x' "
                               "WHERE id = %s", (lid,), errors.RaiseException)
            self.assertIn("ticket and identity never change", str(exc))

    def test_the_link_outlives_the_prune(self) -> None:
        with _rolled_back() as conn:
            rid = self.payout(conn)
            lid = self.payout_link(conn, rid, 0)
            conn.execute("DELETE FROM payout_requests WHERE id = %s", (rid,))  # payout_prune's own DELETE
            self.assertEqual(ledger.combo_link_request(lid, conn=conn).legs[0]["market_ticker"],
                             LEGS[0]["market_ticker"])


class Grants(ComboLinkSqlCase):
    def test_grants(self) -> None:
        cases = {
            ("anon", "kalshi_combo_links", "SELECT"): False,
            ("anon", "kalshi_signed_calls", "SELECT"): False,
            ("anon", "parlay_placements", "SELECT"): False,
            ("authenticated", "kalshi_combo_links", "SELECT"): True,
            ("authenticated", "kalshi_combo_links", "INSERT"): True,
            ("authenticated", "kalshi_combo_links", "UPDATE"): False,
            ("authenticated", "kalshi_combo_links", "DELETE"): False,
            ("authenticated", "kalshi_signed_calls", "SELECT"): True,
            ("authenticated", "kalshi_signed_calls", "INSERT"): False,
            ("authenticated", "kalshi_signed_calls", "UPDATE"): False,
            ("authenticated", "parlay_placements", "SELECT"): True,
            ("authenticated", "parlay_placements", "INSERT"): True,
            ("authenticated", "parlay_placements", "UPDATE"): False,
            ("valemont_readonly", "kalshi_combo_links", "SELECT"): True,
            ("valemont_readonly", "kalshi_signed_calls", "SELECT"): True,
            ("valemont_readonly", "parlay_placements", "SELECT"): True,
        }
        with _rolled_back() as conn:
            for (role, table, priv), want in cases.items():
                with self.subTest(role=role, table=table, priv=priv):
                    got = conn.execute("SELECT has_table_privilege(%s, %s, %s)",
                                       (role, f"public.{table}", priv)).fetchone()[0]
                    self.assertEqual(got, want)
            self.assertFalse(conn.execute(
                "SELECT has_function_privilege('authenticated', 'public.parlay_ticket_facts(bigint)', 'EXECUTE')"
            ).fetchone()[0])


if __name__ == "__main__":
    unittest.main()
