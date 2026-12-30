"""System jobs: the tracked wrapper, health monitor, db size alerts, the job
queue, the registry, and main.py's new "system jobs only" mode.

No database, no network: every ledger function used is replaced by an
in-memory fake, the real pool raises, and core.push.send is stubbed.
"""

from __future__ import annotations

import os
import sys
import unittest
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path
from typing import Any
from unittest import mock

from core import jobs, ledger, push, system_jobs
from core.jobs import SystemJob, describe, run_tracked
from core.ledger import JobHealth, QueuedJob
from core.orchestrator import Orchestrator


#: The real reader, captured before any test patches it (IntervalChange).
REAL_JOB_HEALTH_ROWS = ledger.job_health_rows


def _refuse_database(*a: Any, **k: Any) -> Any:
    raise AssertionError("a system-job test reached the real database pool")


def row(job: str, *, failures: int = 0, stale: bool = False, state: str = "ok",
        error: str | None = None, interval: int = 60, stale_since_boot: bool | None = None) -> JobHealth:
    return JobHealth(job=job, expected_interval_s=interval, last_ok_at=None, last_error=error,
                     consecutive_failures=failures, alert_state=state, stale=stale,
                     stale_since_boot=stale_since_boot)


@dataclass
class FakeLedger:
    calls: list[tuple[str, tuple[Any, ...]]] = field(default_factory=list)
    health: list[JobHealth] = field(default_factory=list)
    size: tuple[int, list[tuple[str, int]]] = (0, [])
    sent_kinds: set[str] = field(default_factory=set)
    queue: list[QueuedJob] = field(default_factory=list)
    fail_on: set[str] = field(default_factory=set)

    def _rec(self, name: str, *args: Any) -> None:
        if name in self.fail_on:
            raise ConnectionError(f"{name}: database unreachable")
        self.calls.append((name, args))

    def names(self) -> list[str]:
        return [c[0] for c in self.calls]

    # job health
    def job_register(self, job, interval): self._rec("job_register", job, interval)
    def job_started(self, job): self._rec("job_started", job)
    def job_succeeded(self, job, note=None): self._rec("job_succeeded", job)
    def job_failed(self, job, error): self._rec("job_failed", job, error)
    def job_health_rows(self, **kw):
        self.health_kw = kw
        return list(self.health)
    def set_job_alert_state(self, job, state): self._rec("set_job_alert_state", job, state)
    # db size
    def database_size(self, top: int = 10): return self.size
    def notification_sent_since(self, kind, hours): return kind in self.sent_kinds
    # queue
    def queue_fail_exhausted(self): self._rec("queue_fail_exhausted"); return 0
    def queue_claim(self): return self.queue.pop(0) if self.queue else None
    def queue_done(self, job_id): self._rec("queue_done", job_id)
    def queue_retry(self, job_id, error, delay): self._rec("queue_retry", job_id, error, delay)
    def queue_fail(self, job_id, error): self._rec("queue_fail", job_id, error)
    # goals (tests/test_goals.py drives these; here they only keep boot quiet)
    def goal_periods_to_roll(self, horizon): return []
    def carry_over_goals(self, horizon, from_date): self._rec("carry_over_goals", horizon, from_date); return 0
    def this_week_goal_counts(self): return ledger.WeekGoalCounts(open=0, done=0, carried_in=0)
    # capital (tests/test_capital.py drives these; here no mode has data)
    def capital_local_today(self): return date(2026, 10, 9)
    def capital_first_day(self, mode): return None
    def write_capital_snapshots(self, mode, first, last): self._rec("write_capital_snapshots", mode, first, last); return 0


class SystemTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.ledger = FakeLedger()
        names = ("job_register", "job_started", "job_succeeded", "job_failed", "job_health_rows",
                 "set_job_alert_state", "database_size", "notification_sent_since",
                 "queue_fail_exhausted", "queue_claim", "queue_done", "queue_retry", "queue_fail",
                 "goal_periods_to_roll", "carry_over_goals", "this_week_goal_counts",
                 "capital_local_today", "capital_first_day", "write_capital_snapshots")
        for name in names:
            p = mock.patch.object(ledger, name, getattr(self.ledger, name))
            p.start()
            self.addCleanup(p.stop)
        self.pushes: list[push.Message] = []
        self.push_error: Exception | None = None

        def fake_send(message: push.Message, **_: Any) -> list[push.SendResult]:
            if self.push_error:
                raise self.push_error
            self.pushes.append(message)
            return [push.SendResult("owner", 1, "sent", ())]

        for p in (mock.patch.object(ledger, "_pool", _refuse_database),
                  mock.patch.object(push, "send", fake_send)):
            p.start()
            self.addCleanup(p.stop)


# ------------------------------------------------------------------ wrapper

class Describe(unittest.TestCase):
    def test_secrets_are_redacted(self) -> None:
        for raw in (
            "connection to postgresql://postgres.abc:hunter2@aws-0.pooler.supabase.com:5432/postgres failed",
            "auth failed: password=hunter2 user=x",
            "header Authorization: Bearer abc.def.ghi rejected",
            "api_key=sk-ant-123 invalid",
        ):
            with self.subTest(raw=raw[:30]):
                text = describe(RuntimeError(raw))
                self.assertNotIn("hunter2", text)
                self.assertNotIn("abc.def.ghi", text)
                self.assertNotIn("sk-ant-123", text)
                self.assertIn("[redacted]", text)

    def test_one_line_and_bounded(self) -> None:
        text = describe(ValueError("a\nb" + "x" * 1000))
        self.assertNotIn("\n", text)
        self.assertLessEqual(len(text), jobs.ERROR_MAX)
        self.assertTrue(text.startswith("ValueError: a b"))


class RunTracked(SystemTestCase):
    def job(self, fn) -> SystemJob:
        from apscheduler.triggers.interval import IntervalTrigger
        return SystemJob("probe", 60, IntervalTrigger(seconds=60), fn)

    def test_success_records_start_then_ok(self) -> None:
        run_tracked(self.job(lambda: None))
        self.assertEqual(self.ledger.names(), ["job_started", "job_succeeded"])

    def test_failure_is_recorded_redacted_and_reraised(self) -> None:
        def boom() -> None:
            raise RuntimeError("password=hunter2 nope")
        with self.assertRaises(RuntimeError):
            run_tracked(self.job(boom))
        self.assertEqual(self.ledger.names(), ["job_started", "job_failed"])
        recorded = self.ledger.calls[1][1][1]
        self.assertNotIn("hunter2", recorded)

    def test_a_dead_database_does_not_swallow_the_jobs_own_error(self) -> None:
        self.ledger.fail_on = {"job_started", "job_failed"}
        with self.assertRaises(KeyError):
            run_tracked(self.job(lambda: {}["missing"]))

    def test_success_that_cannot_be_recorded_raises(self) -> None:
        self.ledger.fail_on = {"job_succeeded"}
        with self.assertRaises(ConnectionError):
            run_tracked(self.job(lambda: None))

    def test_names_are_snake_case(self) -> None:
        from apscheduler.triggers.interval import IntervalTrigger
        with self.assertRaises(ValueError):
            SystemJob("Heart-Beat", 60, IntervalTrigger(seconds=60), lambda: None)


# ---------------------------------------------------------- health monitor

class HealthMonitor(SystemTestCase):
    WATCHED = ["heartbeat", "health_monitor"]

    def test_two_consecutive_failures_alert_once(self) -> None:
        self.ledger.health = [row("heartbeat", failures=2, error="RuntimeError: x")]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(len(self.pushes), 1)
        msg = self.pushes[0]
        self.assertEqual((msg.kind, msg.deep_link), ("job_health", "/settings/health"))
        self.assertIn("failed 2 times", msg.body)
        self.assertIn(("set_job_alert_state", ("heartbeat", "alerted")), self.ledger.calls)

    def test_one_failure_is_not_yet_an_incident(self) -> None:
        self.ledger.health = [row("heartbeat", failures=1)]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes, [])

    def test_stale_alerts(self) -> None:
        self.ledger.health = [row("heartbeat", stale=True)]
        system_jobs.check_health(self.WATCHED)
        self.assertIn("has not succeeded on schedule", self.pushes[0].body)

    def test_the_monitor_never_calls_itself_stale(self) -> None:
        # The redeploy case: the old process stopped and the new one waited
        # 90 s, so the monitor's own row is older than 2x60 s on its first
        # pass. That used to push a false "needs attention" + "Recovered" pair.
        self.ledger.health = [row("health_monitor", stale=True)]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes, [])
        self.assertNotIn("set_job_alert_state", self.ledger.names())

    def test_the_monitors_own_failures_still_alert(self) -> None:
        self.ledger.health = [row("health_monitor", failures=2, error="ConnectionError: x")]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes[0].title, "health_monitor needs attention")

    def test_other_jobs_are_still_judged_stale_alongside_the_monitor(self) -> None:
        self.ledger.health = [row("health_monitor", stale=True), row("heartbeat", stale=True)]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual([m.title for m in self.pushes], ["heartbeat needs attention"])

    def test_a_self_stale_alert_from_before_the_fix_is_closed(self) -> None:
        self.ledger.health = [row("health_monitor", stale=True, state="alerted")]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual([m.title for m in self.pushes], ["Recovered: health_monitor"])

    def test_an_open_incident_does_not_alert_again(self) -> None:
        self.ledger.health = [row("heartbeat", failures=7, state="alerted")]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes, [])

    def test_recovery_sends_one_push_and_closes(self) -> None:
        self.ledger.health = [row("heartbeat", state="alerted")]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes[0].title, "Recovered: heartbeat")
        self.assertIn(("set_job_alert_state", ("heartbeat", "ok")), self.ledger.calls)

    def test_a_failed_push_leaves_the_incident_open_to_retry(self) -> None:
        self.push_error = push.PushError("no active push subscriptions")
        self.ledger.health = [row("heartbeat", failures=3)]
        system_jobs.check_health(self.WATCHED)
        self.assertNotIn("set_job_alert_state", self.ledger.names())

    def test_an_unscheduled_alerting_job_is_closed_as_recovered(self) -> None:
        # The drill after HEALTH_DRILL is unset: no longer scheduled at all.
        self.ledger.health = [row("health_drill", failures=9, state="alerted")]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes[0].title, "Recovered: health_drill")
        self.assertIn("no longer scheduled", self.pushes[0].body)

    def test_an_unscheduled_quiet_job_is_ignored(self) -> None:
        self.ledger.health = [row("old_job", failures=9, stale=True)]
        system_jobs.check_health(self.WATCHED)
        self.assertEqual(self.pushes, [])


class IntervalChange(SystemTestCase):
    """db/060 (owner, 2026-11-02): a job's staleness restarts when its
    expected interval changes. PR #64 moved arsenal_pool from a week to 6 h;
    measured from its last weekly run (Nov 1 09:30 UTC) it read stale at the
    next boot and pushed a false "needs attention" at 21:18 UTC."""

    from datetime import datetime as _dt, timezone as _tz
    LAST_OK = _dt(2026, 11, 1, 9, 30, tzinfo=_tz.utc)
    CHANGED = _dt(2026, 11, 2, 21, 17, tzinfo=_tz.utc)
    SIX_H = 6 * 60 * 60

    def test_an_interval_change_restarts_the_clock(self) -> None:
        at_boot = self.CHANGED + timedelta(minutes=1)
        # The bug: measured from the last good run, 36 h > 2 x 6 h.
        self.assertTrue(ledger.job_stale(at_boot, self.SIX_H, self.LAST_OK, at_boot, None))
        # The fix: from the change, 1 minute < 12 h.
        self.assertFalse(ledger.job_stale(at_boot, self.SIX_H, self.LAST_OK, at_boot, self.CHANGED))
        # The restart is a grace, not an exemption: 12 h after the change with no run, it is stale.
        later = self.CHANGED + timedelta(hours=12, seconds=1)
        self.assertTrue(ledger.job_stale(later, self.SIX_H, self.LAST_OK, later, self.CHANGED))
        # A good run after the change counts from that run.
        ran = self.CHANGED + timedelta(hours=2)
        self.assertFalse(ledger.job_stale(ran + timedelta(hours=11), self.SIX_H, ran, ran, self.CHANGED))
        self.assertTrue(ledger.job_stale(ran + timedelta(hours=13), self.SIX_H, ran, ran, self.CHANGED))

    def test_without_a_change_the_old_rule_holds(self) -> None:
        now = self.LAST_OK + timedelta(minutes=121)
        self.assertTrue(ledger.job_stale(now, 60, self.LAST_OK, now, None))
        self.assertFalse(ledger.job_stale(self.LAST_OK + timedelta(seconds=119), 60, self.LAST_OK, now, None))
        # Never ok: from the last update, as before.
        self.assertTrue(ledger.job_stale(now, 60, None, self.LAST_OK, None))
        self.assertFalse(ledger.job_stale(now, 60, None, None, None))
        # An older change never makes a fresher run look stale.
        self.assertFalse(ledger.job_stale(now, 7200, self.LAST_OK, now, self.LAST_OK - timedelta(days=3)))

    def test_rows_are_judged_on_the_database_clock(self) -> None:
        db_now = self.CHANGED + timedelta(minutes=1)
        raw = [("arsenal_pool", self.SIX_H, self.LAST_OK, None, 0, "ok", db_now, db_now, self.CHANGED),
               ("heartbeat", 60, self.LAST_OK, None, 0, "ok", db_now, db_now, None)]
        conn = mock.Mock()
        conn.execute.return_value.fetchall.return_value = raw
        # SystemTestCase patches ledger.job_health_rows; this is the real one, given a fake connection.
        real = REAL_JOB_HEALTH_ROWS(conn=conn)
        self.assertEqual({r.job: r.stale for r in real}, {"arsenal_pool": False, "heartbeat": True})
        self.assertEqual(conn.execute.call_args[0][0], ledger.JOB_HEALTH_ROWS_SQL)

    def test_the_register_sql_stamps_only_a_real_change(self) -> None:
        sql = " ".join(ledger.JOB_REGISTER_SQL.split())
        self.assertIn("interval_changed_at = CASE WHEN job_health.expected_interval_s <> "
                      "EXCLUDED.expected_interval_s THEN now() ELSE job_health.interval_changed_at END", sql)
        self.assertIn("interval_changed_at", ledger.JOB_HEALTH_ROWS_SQL)
        migration = (Path(__file__).resolve().parents[2] / "db" / "060_job_interval_changed.sql").read_text(
            encoding="utf-8")
        self.assertIn("ADD COLUMN IF NOT EXISTS interval_changed_at timestamptz", migration)

    def test_no_false_alert_right_after_the_change(self) -> None:
        # The monitor acts on `stale` as computed: with the change it is False, so no push.
        self.ledger.health = [row("arsenal_pool", interval=self.SIX_H, stale=False)]
        system_jobs.check_health({"arsenal_pool"})
        self.assertEqual(self.pushes, [])
        # ...and the same row judged by the old rule would have pushed.
        self.ledger.health = [row("arsenal_pool", interval=self.SIX_H, stale=True)]
        system_jobs.check_health({"arsenal_pool"})
        self.assertEqual([p.title for p in self.pushes], ["arsenal_pool needs attention"])


class BootGrace(SystemTestCase):
    """Owner, Nov 9: every job gets a grace after the worker's boot, counted
    from max(last_ok_at, boot_at) for 2x its interval, before it can alert.
    sports_live (60 s, first run 90 s after boot) pushed a false "needs
    attention" + "Recovered" pair on each of Nov 9's three redeploys
    (notifications 1080-1085)."""

    from datetime import datetime as _dt, timezone as _tz
    BOOT = _dt(2026, 11, 9, 20, 36, 40, tzinfo=_tz.utc)

    def test_a_60s_job_right_after_boot_is_not_stale_past_the_grace_it_is(self) -> None:
        first_pass = self.BOOT + timedelta(seconds=90)   # the monitor's first pass
        # The old process's last good run, 3 min before boot (a drain plus a
        # deploy): without the grace it is stale at the first pass (the bug).
        old_ok = self.BOOT - timedelta(minutes=3)
        self.assertTrue(ledger.job_stale(first_pass, 60, old_ok, old_ok, None))
        self.assertFalse(ledger.job_stale(first_pass, 60, old_ok, old_ok, None, since=self.BOOT))
        # Still never run 2 x 60 s after boot: stale, the grace is over.
        late = self.BOOT + timedelta(seconds=121)
        self.assertTrue(ledger.job_stale(late, 60, old_ok, old_ok, None, since=self.BOOT))
        # A run after boot counts from that run, as before.
        ran = self.BOOT + timedelta(seconds=90)
        self.assertFalse(ledger.job_stale(ran + timedelta(seconds=100), 60, ran, ran, None, since=self.BOOT))

    def test_no_alert_inside_the_grace_an_alert_after_it(self) -> None:
        self.ledger.health = [row("sports_live", stale=True, stale_since_boot=False)]
        system_jobs.check_health(["sports_live"])
        self.assertEqual(self.pushes, [])
        self.assertNotIn("set_job_alert_state", self.ledger.names())
        self.ledger.health = [row("sports_live", stale=True, stale_since_boot=True)]
        system_jobs.check_health(["sports_live"])
        self.assertEqual([p.title for p in self.pushes], ["sports_live needs attention"])

    def test_the_grace_never_closes_an_open_incident(self) -> None:
        # Alerted before the restart and still stale: no false "Recovered".
        self.ledger.health = [row("sports_live", stale=True, stale_since_boot=False, state="alerted")]
        system_jobs.check_health(["sports_live"])
        self.assertEqual(self.pushes, [])
        # It recovers when the job really runs again.
        self.ledger.health = [row("sports_live", stale=False, stale_since_boot=False, state="alerted")]
        system_jobs.check_health(["sports_live"])
        self.assertEqual([p.title for p in self.pushes], ["Recovered: sports_live"])

    def test_failures_are_never_held_by_the_grace(self) -> None:
        self.ledger.health = [row("sports_live", failures=2, stale_since_boot=False)]
        system_jobs.check_health(["sports_live"])
        self.assertEqual([p.title for p in self.pushes], ["sports_live needs attention"])

    def test_the_monitor_passes_its_boot_and_the_rows_carry_both_readings(self) -> None:
        with mock.patch.object(system_jobs, "BOOT_AT", self.BOOT):
            system_jobs.check_health(["sports_live"])
        self.assertEqual(self.ledger.health_kw["boot_at"], self.BOOT)
        db_now = self.BOOT + timedelta(seconds=90)
        old_ok = self.BOOT - timedelta(minutes=3)
        conn = mock.Mock()
        conn.execute.return_value.fetchall.return_value = [
            ("sports_live", 60, old_ok, None, 0, "ok", db_now, old_ok, None)]
        [r] = REAL_JOB_HEALTH_ROWS(conn=conn, boot_at=self.BOOT)
        self.assertEqual((r.stale, r.stale_since_boot), (True, False))
        [r] = REAL_JOB_HEALTH_ROWS(conn=conn)
        self.assertIsNone(r.stale_since_boot)

    def test_the_grace_counts_from_the_jobs_own_first_run(self) -> None:
        # bets_live (60 s) first runs 180 s after boot: 2 x 60 s from boot is
        # over before it can have run (the false pairs of Dec 28).
        old_ok = self.BOOT - timedelta(minutes=3)

        def stale_at(seconds: int, delays: dict[str, int]) -> bool | None:
            conn = mock.Mock()
            conn.execute.return_value.fetchall.return_value = [
                ("bets_live", 60, old_ok, None, 0, "ok", self.BOOT + timedelta(seconds=seconds), old_ok, None)]
            [r] = REAL_JOB_HEALTH_ROWS(conn=conn, boot_at=self.BOOT, start_delays=delays)
            return r.stale_since_boot

        self.assertTrue(stale_at(150, {}))
        self.assertFalse(stale_at(150, {"bets_live": 180}))
        self.assertFalse(stale_at(299, {"bets_live": 180}))
        self.assertTrue(stale_at(301, {"bets_live": 180}), "still never run 2 x 60 s after its first run was due")

    def test_the_monitor_passes_every_jobs_start_delay(self) -> None:
        with mock.patch.object(system_jobs, "BOOT_AT", None), mock.patch.object(system_jobs, "START_DELAYS", {}):
            built = {j.name: j for j in system_jobs.build_system_jobs({})}
            system_jobs.check_health(["bets_live"])
            delays = self.ledger.health_kw["start_delays"]
        self.assertEqual(delays, {name: j.start_delay_s for name, j in built.items()})
        self.assertGreater(delays["bets_live"], 0)

    def test_build_system_jobs_stamps_the_boot(self) -> None:
        with mock.patch.object(system_jobs, "BOOT_AT", None):
            system_jobs.build_system_jobs({})
            self.assertIsNotNone(system_jobs.BOOT_AT)


class ExternalWatchdog(SystemTestCase):
    """The 'watchdog' row is written by the Vercel route, which owns its
    alert_state ("worker down"). The monitor alerts only on the row going
    stale (cron stopped calling), with its own state, and never touches
    alert_state, so neither incident can close the other."""

    WATCHED = ["heartbeat", "health_monitor"]

    def setUp(self) -> None:
        super().setUp()
        p = mock.patch.dict(system_jobs._external_alerted, clear=True)
        p.start()
        self.addCleanup(p.stop)

    def check(self, *, stale: bool, state: str = "ok") -> None:
        self.ledger.health = [row("watchdog", stale=stale, state=state, interval=300)]
        system_jobs.check_health(self.WATCHED)

    def test_stale_alerts_once_resumed_pushes_once_and_alert_state_is_never_written(self) -> None:
        self.check(stale=True)
        self.check(stale=True)
        self.check(stale=False)
        self.check(stale=False)
        self.assertEqual([m.kind for m in self.pushes], ["watchdog_stale", "watchdog_resumed"])
        self.assertEqual(self.pushes[0].deep_link, "/settings/health")
        self.assertNotIn("set_job_alert_state", self.ledger.names())

    def test_the_routes_own_worker_down_state_is_not_the_monitors_business(self) -> None:
        # The bug this fixes: the route marked the row 'alerted' (worker down)
        # while cron kept calling. The monitor must neither push nor reset it.
        self.check(stale=False, state="alerted")
        self.assertEqual(self.pushes, [])
        self.assertNotIn("set_job_alert_state", self.ledger.names())

    def test_a_stale_row_alerted_before_a_restart_is_adopted_not_repushed(self) -> None:
        self.ledger.sent_kinds = {"watchdog_stale"}
        self.check(stale=True)
        self.assertEqual(self.pushes, [])
        self.check(stale=False)  # and its recovery is still announced
        self.assertEqual([m.kind for m in self.pushes], ["watchdog_resumed"])

    def test_a_stale_row_never_alerted_is_pushed_after_a_restart(self) -> None:
        self.check(stale=True)
        self.assertEqual([m.kind for m in self.pushes], ["watchdog_stale"])

    def test_a_failed_push_is_retried_next_pass(self) -> None:
        self.push_error = push.PushError("no active push subscriptions")
        self.check(stale=True)
        self.push_error = None
        self.check(stale=True)
        self.assertEqual([m.kind for m in self.pushes], ["watchdog_stale"])

    def test_an_external_row_is_watched_even_though_it_is_not_scheduled_here(self) -> None:
        # Not in WATCHED, yet not treated as an unscheduled job to close out.
        self.check(stale=True)
        self.assertNotIn("no longer scheduled", self.pushes[0].body)


# ----------------------------------------------------------------- db size

class DbSize(SystemTestCase):
    MB = system_jobs.MB

    def test_below_400_is_quiet(self) -> None:
        self.ledger.size = (399 * self.MB, [("kalshi_candles", 300 * self.MB)])
        system_jobs.check_db_size()
        self.assertEqual(self.pushes, [])

    def test_400_pushes_once(self) -> None:
        self.ledger.size = (420 * self.MB, [("kalshi_candles", 300 * self.MB)])
        system_jobs.check_db_size()
        self.assertEqual([m.kind for m in self.pushes], ["db_size_400"])
        self.assertIn("kalshi_candles", self.pushes[0].body)

    def test_450_pushes_its_own_alert_only(self) -> None:
        self.ledger.size = (460 * self.MB, [])
        system_jobs.check_db_size()
        self.assertEqual([m.kind for m in self.pushes], ["db_size_450"])

    def test_already_alerted_this_month_is_quiet(self) -> None:
        self.ledger.size = (420 * self.MB, [])
        self.ledger.sent_kinds = {"db_size_400"}
        system_jobs.check_db_size()
        self.assertEqual(self.pushes, [])


# --------------------------------------------------------------- job queue

class Queue(SystemTestCase):
    def test_noop_completes(self) -> None:
        self.ledger.queue = [QueuedJob(1, "noop", {}, 1)]
        system_jobs.poll_queue()
        self.assertIn(("queue_done", (1,)), self.ledger.calls)

    def test_a_failure_retries_with_backoff(self) -> None:
        def boom(_: Any) -> None:
            raise RuntimeError("flaky")
        self.ledger.queue = [QueuedJob(2, "flaky", {}, 2)]
        system_jobs.poll_queue({"flaky": boom})
        name, (job_id, error, delay) = self.ledger.calls[-1]
        self.assertEqual((name, job_id, delay), ("queue_retry", 2, timedelta(seconds=60)))
        self.assertIn("flaky", error)

    def test_the_fifth_failure_is_final(self) -> None:
        def boom(_: Any) -> None:
            raise RuntimeError("still broken")
        self.ledger.queue = [QueuedJob(3, "flaky", {}, 5)]
        system_jobs.poll_queue({"flaky": boom})
        self.assertEqual(self.ledger.calls[-1][0], "queue_fail")

    def test_an_unknown_kind_fails_at_once(self) -> None:
        self.ledger.queue = [QueuedJob(4, "mystery", {}, 1)]
        system_jobs.poll_queue()
        self.assertEqual(self.ledger.calls[-1], ("queue_fail", (4, "no handler for kind 'mystery'")))

    def test_backoff_doubles(self) -> None:
        self.assertEqual([system_jobs.backoff(n).total_seconds() for n in (1, 2, 3, 4)],
                         [30, 60, 120, 240])

    def test_abandoned_jobs_are_swept_first(self) -> None:
        system_jobs.poll_queue()
        self.assertEqual(self.ledger.names(), ["queue_fail_exhausted"])

    def test_a_run_stops_claiming_after_its_budget_and_finishes_the_job_in_hand(self) -> None:
        # Owner, Nov 30: arsenal_pool_collect's verify jobs held one run for minutes.
        t = [0.0]

        def slow(_: Any) -> None:
            t[0] += 3.0  # each job takes 3 s
        self.ledger.queue = [QueuedJob(i, "slow", {}, 1) for i in range(10, 20)]
        system_jobs.poll_queue({"slow": slow}, clock=lambda: t[0])
        done = [args[0] for name, args in self.ledger.calls if name == "queue_done"]
        self.assertEqual(done, [10, 11])  # 0 s and 3 s claim; at 6 s (>= 5) it stops
        self.assertEqual(len(self.ledger.queue), 8)  # left for the next tick

    def test_one_long_job_still_runs_whole(self) -> None:
        t = [0.0]

        def long(_: Any) -> None:
            t[0] += 80.0
        self.ledger.queue = [QueuedJob(30, "long", {}, 1), QueuedJob(31, "long", {}, 1)]
        system_jobs.poll_queue({"long": long}, clock=lambda: t[0])
        self.assertEqual([a[0] for n, a in self.ledger.calls if n == "queue_done"], [30])


# ---------------------------------------------------------------- registry

class Registry(unittest.TestCase):
    def test_default_jobs(self) -> None:
        built = {j.name: j for j in system_jobs.build_system_jobs({})}
        self.assertEqual(set(built), {"heartbeat", "health_monitor", "db_size", "job_queue", "egress", "keep_warm",
                                     "goals_rollover", "goals_monday_push", "capital_snapshot",
                          "morning_brief", "morning_brief_push",
                          "feed_ingest", "feed_tech_summarize", "feed_summarize", "feed_score", "feed_why",
                          "feed_repo_why", "feed_profile", "feed_prune", "tech_repos",
                          "screening_match", "screening_refresh", "screening_recs", "screening_release_push",
                          "arsenal_pool", "arsenal_pool_collect", "arsenal_drop", "arsenal_verify",
                          "arsenal_outcome", "arsenal_arm_verify", "arsenal_arm_sweep",
                           "arsenal_title_hook", "arsenal_title_hook_sweep", "sports_schedule", "sports_live",
                           "kalshi_map", "kalshi_board", "kalshi_board_refresh", "consensus",
                           "price_combo", "combo_prune", "build_payout", "payout_prune", "kalshi_combo_link", "kalshi_account", "bets_live", "vision_detect", "style_dna", "parlay_requote",
                           "parlay_slot_drop", "parlay_legs_capture", "parlay_hit_push", "parlay_ready_push"})
        # db/054 (Chat 5): the pool Sundays 03:30, the drop daily 05:30 (both
        # Chicago, both at boot), collect every 10 min; verify runs per queued
        # item, never on its own.
        # arsenal_pool: every 6 h at :30 Chicago (03:30 Sunday is still a run),
        # so a thin category refills the same day (owner, 2026-11-02).
        pool_trigger = built["arsenal_pool"].trigger
        self.assertEqual((str(pool_trigger.fields[4]), str(pool_trigger.fields[5]), str(pool_trigger.fields[6]),
                          str(pool_trigger.timezone)), ("*", "3,9,15,21", "30", "America/Chicago"))
        self.assertEqual(built["arsenal_pool"].expected_interval_s, 6 * 60 * 60)
        # The drop: 05:30, then every 30 min to 21:30 (a deferred drop retries; owner, 2026-10-16).
        first, retries = built["arsenal_drop"].trigger.triggers
        self.assertEqual((first.fields[5].expressions[0].first, first.fields[6].expressions[0].first,
                          str(first.timezone)), (5, 30, "America/Chicago"))
        self.assertEqual((str(retries.fields[5]), str(retries.fields[6]), str(retries.timezone)),
                         ("6-21", "0,30", "America/Chicago"))
        self.assertTrue(built["arsenal_pool"].run_at_boot and built["arsenal_drop"].run_at_boot)
        self.assertEqual(built["arsenal_pool_collect"].expected_interval_s, 600)
        self.assertFalse(built["arsenal_verify"].scheduled)
        self.assertIn("arsenal_verify", system_jobs.QUEUE_HANDLERS)
        # db/057: the outcome check, the same shape (queued, its own job_health row).
        self.assertFalse(built["arsenal_outcome"].scheduled)
        self.assertIn(ledger.ARSENAL_OUTCOME_KIND, system_jobs.QUEUE_HANDLERS)
        # db/059: verify on save, the same shape again.
        self.assertFalse(built["arsenal_arm_verify"].scheduled)
        self.assertIn(ledger.ARSENAL_ARM_VERIFY_KIND, system_jobs.QUEUE_HANDLERS)
        self.assertFalse(built["screening_match"].scheduled)
        self.assertTrue(built["screening_refresh"].run_at_boot)
        self.assertEqual((built["screening_refresh"].trigger.fields[5].expressions[0].first,
                          built["screening_refresh"].trigger.fields[6].expressions[0].first,
                          str(built["screening_refresh"].trigger.timezone)), (5, 30, "America/Chicago"))
        # Phase 4 (db/053): recommendations at 04:30 and at boot; the release push at 08:30.
        for name, at in (("screening_recs", (4, 30)), ("screening_release_push", (8, 30))):
            self.assertTrue(built[name].run_at_boot)
            self.assertEqual((built[name].trigger.fields[5].expressions[0].first,
                              built[name].trigger.fields[6].expressions[0].first,
                              str(built[name].trigger.timezone)), (*at, "America/Chicago"))
        self.assertIn("screening_rerank", system_jobs.QUEUE_HANDLERS)
        self.assertIn("screening_test_release_push", system_jobs.QUEUE_HANDLERS)
        self.assertEqual(built["feed_ingest"].expected_interval_s, 1800)
        self.assertFalse(built["feed_tech_summarize"].scheduled)
        self.assertFalse(built["feed_summarize"].scheduled)
        self.assertFalse(built["feed_score"].scheduled)
        self.assertFalse(built["feed_why"].scheduled)
        self.assertFalse(built["feed_repo_why"].scheduled)
        # db/049: daily at 07:00 Chicago, and at boot (the job skips itself
        # when today's run already succeeded).
        self.assertTrue(built["tech_repos"].run_at_boot)
        self.assertEqual(built["tech_repos"].expected_interval_s, 86400)
        self.assertEqual((built["tech_repos"].trigger.fields[5].expressions[0].first,
                          built["tech_repos"].trigger.fields[6].expressions[0].first,
                          str(built["tech_repos"].trigger.timezone)), (7, 0, "America/Chicago"))
        self.assertTrue(built["feed_profile"].run_at_boot)
        self.assertEqual((built["feed_profile"].trigger.fields[5].expressions[0].first,
                          str(built["feed_profile"].trigger.timezone)), (4, "America/Chicago"))
        self.assertFalse(built["feed_prune"].run_at_boot)
        # db/073: a redeploy must never spend Odds API credits.
        self.assertFalse(built["consensus"].run_at_boot)
        trig = str(built["consensus"].trigger)
        self.assertIn("hour='10,16'", trig)
        self.assertIn("minute='15'", trig)
        self.assertEqual(str(built["consensus"].trigger.timezone), "America/Chicago")
        self.assertEqual(str(built["feed_prune"].trigger.timezone), "America/Chicago")
        self.assertEqual(built["heartbeat"].expected_interval_s, 60)
        # Fires every 10 s; held to a minute by the monitor, stale after 2 (owner, Nov 30).
        self.assertEqual(built["job_queue"].expected_interval_s, 60)
        self.assertIn("0:00:10", str(built["job_queue"].trigger))
        self.assertEqual(built["job_queue"].misfire_grace, 9)
        self.assertEqual(built["db_size"].expected_interval_s, 86400)
        self.assertEqual(str(built["db_size"].trigger.timezone), "America/Chicago")
        self.assertEqual(built["health_monitor"].start_delay_s, 90)

    def test_keep_warm_reads_everything_and_names_what_failed(self) -> None:
        built = {j.name: j for j in system_jobs.build_system_jobs({})}
        self.assertEqual(built["keep_warm"].expected_interval_s, 180)
        reads, asked = [("home", "A"), ("sports", "B"), ("goals", "C")], []
        with mock.patch.object(system_jobs.ledger, "warm_reads", lambda: reads), \
                mock.patch.object(system_jobs.ledger, "warm_read", asked.append):
            self.assertIn("3 reads", system_jobs.keep_warm().job_note)
        self.assertEqual(asked, ["A", "B", "C"])

        def one_down(sql: str) -> None:
            asked.append(sql)
            if sql == "B":
                raise RuntimeError("timeout")

        asked.clear()
        with mock.patch.object(system_jobs.ledger, "warm_reads", lambda: reads), \
                mock.patch.object(system_jobs.ledger, "warm_read", one_down), \
                self.assertRaisesRegex(RuntimeError, "1 of 3 reads failed: sports"):
            system_jobs.keep_warm()
        self.assertEqual(asked, ["A", "B", "C"])

    def test_the_drill_is_opt_in(self) -> None:
        for value in ("", "false", "1", "yes"):
            with self.subTest(value=value):
                names = {j.name for j in system_jobs.build_system_jobs({"HEALTH_DRILL": value})}
                self.assertNotIn("health_drill", names)
        names = {j.name for j in system_jobs.build_system_jobs({"HEALTH_DRILL": "true"})}
        self.assertIn("health_drill", names)
        with self.assertRaises(RuntimeError):
            system_jobs.health_drill()


# ------------------------------------------------------- orchestrator, main

class SystemOnlyBoot(SystemTestCase):
    def test_orchestrator_starts_with_system_jobs_and_no_agents(self) -> None:
        orchestrator = Orchestrator()
        for job in system_jobs.build_system_jobs({}):
            orchestrator.register_system_job(job)
        orchestrator.start()
        self.addCleanup(orchestrator.shutdown, False)
        ids = {j.id for j in orchestrator._scheduler.get_jobs()}
        self.assertEqual(ids, {"system:heartbeat", "system:keep_warm", "system:health_monitor",
                               "system:db_size", "system:job_queue", "system:egress",
                               "system:goals_rollover", "system:goals_monday_push",
                               "system:capital_snapshot", "system:morning_brief",
                               "system:morning_brief_push", "system:feed_ingest",
                               "system:feed_profile", "system:feed_prune", "system:tech_repos",
                               "system:screening_refresh", "system:screening_recs",
                               "system:screening_release_push", "system:arsenal_pool",
                               "system:arsenal_pool_collect", "system:arsenal_drop",
                               "system:arsenal_arm_sweep", "system:arsenal_title_hook_sweep",
                               "system:sports_schedule", "system:sports_live",
                               "system:kalshi_map", "system:kalshi_board",
                               "system:kalshi_board_refresh", "system:consensus",
                               "system:combo_prune", "system:payout_prune", "system:kalshi_account", "system:bets_live",
                               "system:parlay_requote", "system:parlay_slot_drop", "system:parlay_legs_capture",
                               "system:parlay_hit_push", "system:parlay_ready_push"})
        # screening_match, feed_tech_summarize, feed_summarize, feed_score, feed_why and feed_repo_why
        # are registered (job_health rows, watched) but never scheduled: feed_ingest runs them.
        # arsenal_verify, arsenal_outcome and arsenal_arm_verify the same way: the job_queue handler runs them.
        # 34 with db/065's sports_schedule and sports_live (Chat 7 Phase 1); 35 with db/066's kalshi_map; 37 with db/071's kalshi_board and kalshi_board_refresh; 38 with db/073's consensus; 40 with db/076's price_combo and combo_prune; 41 with db/084's board_snapshot; 42 with parlay_requote (Chat 8 Phase 4.4); 44 with parlay_legs_capture and parlay_hit_push (Phase 4.5); 46 with db/094's build_payout and payout_prune; 47 with parlay_slot_drop (Nov 30); 48 with db/096's vision_detect; 49 with db/100's style_dna; 48 with board_snapshot removed (db/102, M5 done); 49 with db/104's kalshi_combo_link; 50 with parlay_ready_push (Dec 3); 51 with db/110's kalshi_account; 52 with db/112's bets_live.
        self.assertEqual(self.ledger.names().count("job_register"), 52)
        for chained in ("screening_match", "feed_tech_summarize", "feed_summarize", "feed_score", "feed_why",
                        "feed_repo_why", "arsenal_verify", "arsenal_outcome", "arsenal_arm_verify",
                        "arsenal_title_hook", "price_combo", "build_payout", "kalshi_combo_link", "vision_detect", "style_dna"):
            self.assertNotIn(f"system:{chained}", ids)

    def test_disabled_agents_plus_system_jobs_start_rather_than_refuse(self) -> None:
        from tests.support import ScriptedAgent
        from core.orchestrator import Registration, Schedule, every

        ledger_enabled = mock.patch.object(ledger, "agent_enabled", lambda slug: False)
        agent_id = mock.patch.object(ScriptedAgent, "agent_id", 90)
        ledger_enabled.start(); agent_id.start()
        self.addCleanup(ledger_enabled.stop); self.addCleanup(agent_id.stop)
        orchestrator = Orchestrator()
        orchestrator.register(Registration(agent=ScriptedAgent(),
                                           schedule=Schedule(run=every(minutes=1), sweep=every(minutes=1))))
        for job in system_jobs.build_system_jobs({}):
            orchestrator.register_system_job(job)
        orchestrator.start()
        self.addCleanup(orchestrator.shutdown, False)
        self.assertTrue(all(j.id.startswith("system:") for j in orchestrator._scheduler.get_jobs()))

    def test_nothing_at_all_still_refuses(self) -> None:
        with self.assertRaises(RuntimeError):
            Orchestrator().start()

    def test_duplicate_system_job_is_refused(self) -> None:
        orchestrator = Orchestrator()
        job = system_jobs.build_system_jobs({})[0]
        orchestrator.register_system_job(job)
        with self.assertRaises(ValueError):
            orchestrator.register_system_job(job)

    def test_main_without_roster_or_canary_runs_system_jobs_instead_of_refusing(self) -> None:
        sys.modules.pop("main", None)
        with mock.patch("core.paths.load_env"):
            import main
        self.addCleanup(sys.modules.pop, "main", None)
        started: list[Orchestrator] = []
        env = {"DATABASE_URL": "postgresql://unused", "CANARY": "", "ROSTER": "", "HEALTH_DRILL": ""}
        with mock.patch.dict(os.environ, env), \
                mock.patch.object(main, "_refuse", side_effect=AssertionError("refused")), \
                mock.patch.object(Orchestrator, "run_forever", lambda self: started.append(self)):
            main.main()
        self.assertEqual(len(started), 1)
        self.assertEqual(started[0].agents, [])
        self.assertEqual({j.name for j in started[0].system_jobs},
                         {"heartbeat", "health_monitor", "db_size", "job_queue", "egress", "keep_warm",
                          "goals_rollover", "goals_monday_push", "capital_snapshot",
                          "morning_brief", "morning_brief_push",
                          "feed_ingest", "feed_tech_summarize", "feed_summarize", "feed_score", "feed_why",
                          "feed_repo_why", "feed_profile", "feed_prune", "tech_repos",
                          "screening_match", "screening_refresh", "screening_recs", "screening_release_push",
                          "arsenal_pool", "arsenal_pool_collect", "arsenal_drop", "arsenal_verify",
                          "arsenal_outcome", "arsenal_arm_verify", "arsenal_arm_sweep",
                           "arsenal_title_hook", "arsenal_title_hook_sweep", "sports_schedule", "sports_live",
                           "kalshi_map", "kalshi_board", "kalshi_board_refresh", "consensus",
                           "price_combo", "combo_prune", "build_payout", "payout_prune", "kalshi_combo_link", "kalshi_account", "bets_live", "vision_detect", "style_dna", "parlay_requote",
                           "parlay_slot_drop", "parlay_legs_capture", "parlay_hit_push", "parlay_ready_push"})


if __name__ == "__main__":
    unittest.main()
