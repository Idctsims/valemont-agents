"""The harness's quarantine guard counts only the test's own rows (owner, 2026-11-30).

Each case writes, inside ONE transaction that is always rolled back, what a
broken test would write (a run noted 'tests_live' for a real agent, or a
commitment of a real agent under the test's own run), runs the guard's query
on that same connection, and checks it is caught. Nothing survives: the
transaction never commits. A real agent's own write (a worker run with its
own notes) is not counted.
"""

from __future__ import annotations

import os
from datetime import timedelta

import psycopg

from .support import LiveLedgerTestCase, tearDownModule  # noqa: F401

REAL = "parlay_safer"  # any real agent; nothing written for it survives the rollback


class OwnRowsGuard(LiveLedgerTestCase):
    def guard(self, cur: psycopg.Cursor, created: list[int] | None = None) -> dict[str, int]:
        cur.execute(self.OWN_REAL_ROWS, {**self._floors, "created": created or []})
        return dict(zip(self.OWN_TABLES, cur.fetchone()))

    def test_a_tests_live_run_for_a_real_agent_is_caught(self) -> None:
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn, conn.cursor() as cur:
            try:
                cur.execute("SELECT id FROM agents WHERE slug = %s AND NOT is_test", (REAL,))
                real = cur.fetchone()[0]
                cur.execute("INSERT INTO runs (agent_id, status, notes) VALUES (%s, 'running', 'tests_live') "
                            "RETURNING id", (real,))
                run = cur.fetchone()[0]
                cur.execute("INSERT INTO events (agent_id, run_id, kind) VALUES (%s, %s, 'woke')", (real, run))
                got = self.guard(cur)
                self.assertEqual((got["runs"], got["events"]), (1, 1))
            finally:
                conn.rollback()

    def test_a_real_commitment_under_the_tests_run_is_caught_with_its_children(self) -> None:
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn, conn.cursor() as cur:
            try:
                cur.execute("SELECT id FROM agents WHERE slug = %s AND NOT is_test", (REAL,))
                real = cur.fetchone()[0]
                cur.execute("SELECT now()")
                now = cur.fetchone()[0]
                cur.execute(
                    "INSERT INTO commitments (agent_id, run_id, kind, thesis, payload, resolves_after) "
                    "VALUES (%s, %s, 'event_contract', 'guard probe', '{\"invalidation\": \"0\"}', %s) RETURNING id",
                    (real, self.run_id, now + timedelta(days=36500)))
                cid = cur.fetchone()[0]
                cur.execute("INSERT INTO legs (commitment_id, leg_index, subject, market, line, direction, size) "
                            "VALUES (%s, 0, 'TEST-MKT', 'event_contract', 0.4, 'yes', 1)", (cid,))
                got = self.guard(cur)
                self.assertEqual((got["commitments"], got["legs"]), (1, 1))
                # The same row is also caught when the test only knows it by id.
                got = self.guard(cur, created=[cid])
                self.assertEqual(got["commitments"], 1)
            finally:
                conn.rollback()

    def test_a_real_agents_own_run_is_not_the_tests(self) -> None:
        # What the parlay agents do all day: a run with the worker's own notes.
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn, conn.cursor() as cur:
            try:
                cur.execute("SELECT id FROM agents WHERE slug = %s AND NOT is_test", (REAL,))
                real = cur.fetchone()[0]
                cur.execute("INSERT INTO runs (agent_id, status, notes) VALUES (%s, 'running', 'close capture') "
                            "RETURNING id", (real,))
                run = cur.fetchone()[0]
                cur.execute("INSERT INTO events (agent_id, run_id, kind) VALUES (%s, %s, 'capturing')", (real, run))
                self.assertEqual(sum(self.guard(cur).values()), 0)
            finally:
                conn.rollback()

    def test_the_tests_own_rows_pass(self) -> None:
        self.commitment()  # a parked `_test` fixture under this test's run
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn, conn.cursor() as cur:
            self.assertEqual(sum(self.guard(cur, self._created).values()), 0)


#: The backstop (owner, 2026-11-30): links, not counts. A test row and a real
#: row can only meet where a row points at two things: a commitment (its agent
#: and its run's agent) and an event (the same). Legs, resolutions, attempts,
#: snapshots, factors and selections point only at their commitment, so for
#: them the check is the harness's own markers on a REAL commitment (fixtures'
#: `fixture: true` and 'tests_live' thesis, `seal()`'s `sealed_by: tests_live`
#: and 'tests_live fixture sealed', notes starting 'tests_live'). Read-only,
#: counted in the database, every row of the ledger (~1 s on Nov 30); the
#: worker's real writes never match it, so it does not collide.
CROSS_LINKS = """
    WITH real_c AS (SELECT c.id FROM commitments c JOIN agents a ON a.id = c.agent_id WHERE NOT a.is_test)
    SELECT
      (SELECT count(*) FROM commitments c JOIN agents ca ON ca.id = c.agent_id
         JOIN runs r ON r.id = c.run_id JOIN agents ra ON ra.id = r.agent_id
        WHERE ca.is_test <> ra.is_test),
      (SELECT count(*) FROM events e JOIN agents ea ON ea.id = e.agent_id
         JOIN runs r ON r.id = e.run_id JOIN agents ra ON ra.id = r.agent_id
        WHERE ea.is_test <> ra.is_test),
      (SELECT count(*) FROM runs r JOIN agents a ON a.id = r.agent_id
        WHERE NOT a.is_test AND r.notes LIKE 'tests_live%%'),
      (SELECT count(*) FROM commitments c WHERE c.id IN (SELECT id FROM real_c)
          AND (c.payload->>'fixture' = 'true' OR c.thesis LIKE 'tests_live%%')),
      (SELECT count(*) FROM resolutions x WHERE x.commitment_id IN (SELECT id FROM real_c)
          AND x.detail->>'sealed_by' = 'tests_live'),
      (SELECT count(*) FROM resolution_attempts x WHERE x.commitment_id IN (SELECT id FROM real_c)
          AND x.reason LIKE 'tests_live%%'),
      (SELECT count(*) FROM closing_snapshots x WHERE x.commitment_id IN (SELECT id FROM real_c)
          AND x.reason LIKE 'tests_live%%'),
      (SELECT count(*) FROM selections x WHERE x.commitment_id IN (SELECT id FROM real_c)
          AND x.note LIKE 'tests_live%%')
"""
CROSS_NAMES = ("commitment agent vs its run's agent", "event agent vs its run's agent",
               "real run noted tests_live", "real commitment marked as a fixture",
               "real resolution sealed by tests_live", "real attempt from tests_live",
               "real snapshot from tests_live", "real selection noted tests_live")


class CrossLinks(LiveLedgerTestCase):
    def links(self, cur: psycopg.Cursor) -> dict[str, int]:
        cur.execute(CROSS_LINKS)
        return dict(zip(CROSS_NAMES, cur.fetchone()))

    def test_no_test_row_links_to_a_real_one_anywhere_in_the_ledger(self) -> None:
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn, conn.cursor() as cur:
            found = {k: n for k, n in self.links(cur).items() if n}
            conn.rollback()
        self.assertEqual(found, {}, f"test and real rows are linked: {found}")

    def test_it_catches_a_real_commitment_under_a_test_run(self) -> None:
        with psycopg.connect(os.environ["DATABASE_URL"]) as conn, conn.cursor() as cur:
            try:
                cur.execute("SELECT id FROM agents WHERE slug = %s AND NOT is_test", (REAL,))
                real = cur.fetchone()[0]
                cur.execute("SELECT now()")
                now = cur.fetchone()[0]
                cur.execute(
                    "INSERT INTO commitments (agent_id, run_id, kind, thesis, payload, resolves_after) "
                    "VALUES (%s, %s, 'event_contract', 'probe', '{\"invalidation\": \"0\"}', %s) RETURNING id",
                    (real, self.run_id, now + timedelta(days=36500)))
                got = self.links(cur)
                self.assertEqual(got["commitment agent vs its run's agent"], 1)
            finally:
                conn.rollback()
