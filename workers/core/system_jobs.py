"""The worker's own jobs, always scheduled, whatever ROSTER or CANARY says.

    heartbeat        60 s    does nothing; run_tracked's ok stamp IS the beat.
                             The Vercel watchdog reads this row from outside.
    health_monitor   60 s    pushes when a job fails twice running, or its
                             last_ok_at is older than 2 × its interval; one
                             push per incident, one when it recovers.
    db_size          daily   03:00 America/Chicago, and once at boot: logs
                             total + top tables; pushes at 400 MB and again
                             at 450 MB (free tier cap: 500 MB).
    job_queue        10 s    claims queued work with FOR UPDATE SKIP LOCKED,
                             retries with backoff, gives up after 5 attempts.
    health_drill     60 s    HEALTH_DRILL=true only: always fails, to prove
                             the alert path end to end.
    keep_warm        3 min   reads what the pages and Wags open on, so it
                             stays in the database's memory.
    goals_rollover   weekly  Monday 00:01 and the 1st 00:01, America/Chicago,
                             and once at boot: carries every ended week and
                             month not yet rolled (db/021), oldest first.
                             Idempotent, so the boot run is what saves a
                             midnight the worker was down for.
    goals_monday_push weekly Monday 07:00 America/Chicago, never at boot:
                             "Set your week", linking to /goals.
    capital_snapshot daily   00:05 America/Chicago, and once at boot: each
                             mode with data gets every source's closing value
                             (db/026 capital_value_as_of) for every ended day
                             since its first entry that has none yet. Nightly
                             that is yesterday; at boot it is the backfill; a
                             missed night repairs itself on the next pass.
                             Paper and live are written separately, never summed.
    morning_brief    daily   06:15, then every 15 min to 09:30, and at boot:
                             today's brief from the registry's brief sections
                             (core/brief.py). AI first; the deterministic
                             fallback from 09:30, so a brief always exists.
    morning_brief_push daily 09:45, and at boot: "Morning brief" -> /brief,
                             once per date (brief_deliveries); "Late ·" after
                             09:50, skipped after 18:00.
    feed_ingest      30 min  and 20 s after boot: syncs workers/feed/sources.toml
                             (first run only), fetches every active source,
                             dedupes and clusters into stories (feed/ingest.py).
                             Then runs feed_tech_summarize and feed_summarize,
                             whatever the outcome.
    feed_tech_summarize chained, first: Haiku summaries and categories for
                             new TECH stories, official first, and the
                             free-credits push (feed/tech.py, db/045).
    feed_summarize   chained Haiku summaries for new Home and Sports stories (feed/summarize.py).
                             Never scheduled on its own (SystemJob.scheduled
                             False) but registered and watched: stale after an
                             hour means ingest has stopped calling it.
    feed_score       chained after feed_summarize: scores stories that
                             finished summarizing and have no score yet,
                             against the latest interest profiles (feed/profile.py).
    feed_why         chained after feed_score and after feed_profile: the
                             "Why it matters" line for Home's top 8 in For
                             you, asked once per story, at most 20 Haiku calls
                             a day, NULL unless the link is concrete (feed/why.py).
    feed_profile     daily   04:00 America/Chicago, and at boot unless a
                             profile was already built today: rebuilds each
                             pillar's mean vector, profile and learned weights,
                             then rescores every kept story of the last 72 h.
                             Then runs feed_why.
    feed_repo_why    chained after feed_why (both chains): the repo stories'
                             line, a concrete use for one venture or the
                             dashboard, else "General interest." (feed/why.py).
    tech_repos       daily   07:00 America/Chicago, and at boot unless today's
                             run already succeeded: GitHub trending + search,
                             star snapshots, at most 8 repos surfaced as tech
                             stories (feed/repos.py, db/049). Fails loudly on
                             a missing or rejected GITHUB_PUBLIC_READ_TOKEN
                             or a trending page that parses to 0 repos.
    screening_match  chained FIRST after feed_ingest: each new trailer matched
                             to a TMDB title, or recorded unmatched (db/051).
    screening_refresh daily  05:30 America/Chicago, and at boot unless today's
                             run already succeeded: every shelf title's US
                             providers, release date, next episode
                             (screening/jobs.py). TMDB_READ_TOKEN missing or
                             401 fails loudly.
    screening_recs   daily   04:30 America/Chicago, and at boot unless today's
                             run already succeeded: the Screening Room's
                             recommendations from the seeds and the owner's
                             reactions (TMDB lists, embeddings, the profile,
                             For you), the seen-it pass once, then TMDB's
                             official trailers (screening/rec_jobs.py, db/053).
                             A reaction queues a `screening_rerank` (job_queue,
                             debounced by the database): the stored pool
                             re-scored, no TMDB lists.
    screening_release_push daily 08:30 America/Chicago, and at boot until
                             20:00: one push when a Want or Watching title is
                             out, has a new episode, or arrives on one of the
                             owner's services today. Never twice for one title
                             and event; at most one a day (db/053).
    feed_prune       daily   03:15 America/Chicago, never at boot: clears item
                             embeddings older than 72 h; deletes filtered
                             stories (with their items), seeded items and
                             similarity-log rows older than 30 days, kept
                             stories unreacted for 21 days, superseded scores
                             after 7 days and old profiles after 90. A
                             protected story is never deleted (db/039).
                             Each run's per-table deletes and the protected
                             stories held back go to feed_prune_runs (db/061).
    egress           15 min: the day's approximate database egress (every
                             system job's reads, core/egress.py) in job_health
                             and one egress_samples row (db/057; a final row
                             for the day just closed), carried across a
                             restart; ONE push a day past egress.ALERT_MB
                             (owner, 2026-10-15).
    arsenal_pool     6 h     03:30, 09:30, 15:30, 21:30 America/Chicago, and at
                             boot: embeds unembedded references, requeues stale
                             pending items, and submits ONE Message Batch (36
                             refs, 12 words) when the week is due, the pool is
                             short, or any category is under 3 ready or in
                             flight (at most every 12 h; owner, 2026-11-02)
                             (arsenal/pool.py, db/054).
    arsenal_pool_collect 10 min: reads an ended batch, inserts its cards
                             pending, queues one arsenal_verify per item.
    arsenal_verify   queued  (job_queue kind arsenal_verify): one item checked
                             against Wikipedia / Wikiquote / kaikki, then a
                             Haiku judge (arsenal/verify.py).
    arsenal_outcome  queued  (job_queue kind arsenal_outcome, db/057): the
                             three controls, then the outcome check of every
                             unchecked ready reference, each on the record; a
                             conflict holds (arsenal/outcome.py).
    arsenal_arm_verify queued (job_queue kind arsenal_arm_verify, db/059):
                             a saved Arm Me card, verified and then
                             outcome-checked by the same machinery; queued
                             once per card by the save (arsenal/arm.py).
    arsenal_arm_sweep 6 h    and 9 min after boot: saved Arm Me cards whose one
                             verify job failed for good, finished directly,
                             at most 5 a run (arsenal/arm.py sweep_job).
    arsenal_title_hook queued (job_queue kind arsenal_title_hook, db/062):
                             a title first marked finished drafts 3-5
                             references and a Power Word (Sonnet), then each
                             is verified and outcome-checked; once per title,
                             ever (arsenal/hook.py).
    arsenal_title_hook_sweep 6 h, 11 min after boot: hooks whose one job
                             failed for good, finished directly, at most 3 a
                             run (arsenal/hook.py sweep_job).
    arsenal_drop     daily   05:30, then every 30 min to 21:30 America/Chicago,
                             and at boot: today's drop (db/054
                             arsenal_pick_drop, zero AI calls). A no-op once
                             today has one. Pool short: deferred while a batch
                             is open or < 2 h old, else one synchronous top-up
                             verified inline first; still short raises.
    sports_schedule  daily   04:00 America/Chicago, and 30 s after boot: every
                             league in sports_leagues (db/065) from yesterday
                             to today + its days_ahead (db/066: 14 NFL and CFB,
                             7 the rest), upserted by (league, espn_id), only
                             rows whose content changed; also the daily ESPN
                             contract test (sports/jobs.py, docs/sports_data.md).
                             Chains kalshi_map after every run.
    sports_live      60 s    calls ESPN only for a league with an event in play
                             or starting within 15 min (no-time golf rounds and
                             tennis every 10 min on their own day; a TBD start
                             never), from the in-memory cache; stops polling an
                             event live past its stuck-live cap and flags it;
                             idle otherwise, with zero ESPN calls and zero
                             database reads.
    kalshi_map       6 h     chained after sports_schedule, and 10:00, 16:00,
                             22:00 Chicago: links each ESPN event inside the
                             window to its Kalshi event (series -> events ->
                             markets), writes only changed link states, never
                             relinks; also the daily Kalshi contract test
                             (sports/kalshi_map.py, docs/kalshi_mapping.md).
    kalshi_board     18 h    09:30 and 15:30 Chicago, and 150 s after boot:
                             every open Kalshi sports market starting in the
                             next 36 h, fees and combo eligibility, upserted
                             changed-only, then linked, swept and pruned
                             (sports/kalshi_board.py, docs/kalshi_board.md).
    kalshi_board_refresh 15 min  re-prices what starts within 3 h, one event a
                             call, soonest first, <= 300 calls and 300 s;
                             08:00-23:00 Chicago (idle otherwise, so never
                             stale).
    consensus        18 h    10:15 and 16:15 Chicago, never at boot: the
                             Odds API (credit-guarded) and ESPN lines matched
                             exactly to the board's binary markets; books /
                             espn rows, book_lines, the collapse
                             (consensus/job.py, docs/consensus.md).
    price_combo      queued  one owner combo request (db/076): the legs'
                             correlated fair p, answered on the next poll
                             (consensus/combo_job.py, docs/correlation.md).
    combo_prune      daily   03:20 Chicago, never at boot: combo requests and
                             their quotes past 7 days.
    build_payout     queued  one owner "bet $X to win $Y" (db/094): up to 3
                             tickets near the target payout, answered on the
                             next poll (consensus/payout_job.py, docs/payout_target.md).
    payout_prune     daily   03:25 Chicago, never at boot: payout requests and
                             their answers past 7 days.
    kalshi_account 5 min     the owner's REAL Kalshi bets into My Bets, read with
                             the view-only key (venues/kalshi/account_job.py).
                             Idle without the key. Nothing bets.
    bets_live      1 min     what the owner's open bets are worth now, from
                             Kalshi's public prices (venues/kalshi/live_job.py,
                             db/112). Idle with none open. Nothing bets.
    kalshi_combo_link queued one owner "Get Kalshi link" on a parlay ticket
                             (db/104): finds or creates the Kalshi combo with
                             the one signer, answered on the next poll
                             (consensus/combo_link_job.py). Nothing bets.
    parlay_requote   18 h    10:33 and 16:33 Chicago, never at boot, misfire
                             grace 5 min: the parlay slot's one re-quote, shared
                             by the three tiers committing at :45; the board
                             refresh yields while it runs. JobSkipped unless
                             ROSTER=production and a parlay agent is enabled
                             (consensus/parlay_slot.py; Chat 8 Phase 4.4).
    parlay_legs_capture 15 min  each recent parlay leg's player, stat, line,
                             team and period, copied from the board before it
                             prunes (db/091 parlay_leg_display; write-once).
    parlay_hit_push  5 min   one push per ticket settled as a hit in the last
                             12 h, recorded once in parlay_hit_pushes
                             (consensus/parlay_watch.py; Chat 8 Phase 4.5).
    parlay_ready_push 5 min  one push per slot once its tickets are made, 3 min
                             to 3 h after the :45 commit, never twice, nothing
                             for an empty slot (consensus/parlay_watch.py).

Alerts go through core/push.py with deep link /settings/health.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable, Iterable, Mapping

from dataclasses import dataclass, replace

from apscheduler.triggers.combining import OrTrigger
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from arsenal import arm as arsenal_arm
from arsenal import collect as arsenal_collect
from arsenal import drop as arsenal_drop
from arsenal import hook as arsenal_hook
from arsenal import outcome as arsenal_outcome
from arsenal import pool as arsenal_pool
from arsenal import verify as arsenal_verify
from core import ai, brief, egress, ledger, push
from core.jobs import SystemJob, describe, run_tracked
from feed import ingest as feed_ingest
from feed import profile as feed_profile_mod
from feed import repos as feed_repos
from feed import summarize as feed_summarize
from feed import tech as feed_tech
from feed import why as feed_why
from screening import jobs as screening_jobs
from screening import rec_jobs as screening_recs
from sports import jobs as sports_jobs
from sports import kalshi_board
from venues.kalshi import account_job as kalshi_account
from venues.kalshi import live_job as bets_live
from fitlab import detect_job as fitlab_detect
from fitlab import style_dna as fitlab_style
from consensus import combo_job
from consensus import payout_job
from consensus import combo_link_job
from consensus import parlay_slot
from consensus import parlay_watch
from consensus import job as consensus_job
from sports import kalshi_map

log = logging.getLogger("valemont.system")

HEALTH_LINK = "/settings/health"
GOALS_LINK = "/goals"
OWNER_TZ = "America/Chicago"
WEEK_S = 7 * 24 * 60 * 60

#: Rows other processes keep. The Vercel watchdog writes 'watchdog' each time
#: cron-job.org calls it, so the worker notices if that external check dies.
#: Watched for staleness only, with their own incident state (_check_external).
EXTERNAL_JOBS = frozenset({"watchdog"})

FAILURES_TO_ALERT = 2

#: The health monitor's own job name. It is exempt from its own staleness
#: check (see check_health).
MONITOR = "health_monitor"

MB = 1024 * 1024
DB_SIZE_THRESHOLDS_MB = (400, 450)
#: Re-alert a threshold at most once a month while the database stays above it.
DB_SIZE_REALERT_HOURS = 24 * 30

QUEUE_BATCH = 20
#: A poller run stops claiming new jobs after this long (the job in hand still
#: finishes): a batch of queued work spreads over the 10 s ticks instead of
#: holding one run for minutes (owner, Nov 30: arsenal_pool_collect's ~40
#: verify jobs held the 15:40 UTC run ~2-3 min, every tick was skipped, and
#: the monitor pushed "job_queue needs attention" while it was working).
QUEUE_RUN_BUDGET_S = 5.0
#: The poller fires every 10 s but is held to a minute by the monitor (stale
#: after 2 min): one queued job may run that long by itself (a title hook took
#: 23-80 s), and a busy poller is not a dead one.
QUEUE_TICK_S, QUEUE_EXPECTED_S = 10, 60
QUEUE_BACKOFF_BASE = timedelta(seconds=30)  # 30 s, 60 s, 2 min, 4 min
#: A queued job that failed only for the Anthropic account's credit.
QUEUE_CREDIT_DEFER = timedelta(hours=1)


# ------------------------------------------------------------------ heartbeat

def heartbeat() -> None:
    """Nothing to do: the job_health ok stamp written by run_tracked is the beat."""


# --------------------------------------------------------------- keep_warm

KEEP_WARM_JOB = "keep_warm"
KEEP_WARM_S = 3 * 60


@dataclass(frozen=True)
class WarmRun:
    job_note: str


def keep_warm(*, clock: Callable[[], float] = time.monotonic) -> WarmRun:
    """Read what the pages and Wags open on, so it stays in the database's
    memory (owner, 2026-12-29: Home's cards took seconds). The database is
    larger than its 224 MB of shared buffers: pages nobody has read for a while
    are dropped, and the next open waits on the disk (the news search: 3.6-5.8 s
    from disk, ~0.1 s from memory). Reads only; one that fails never stops the
    rest, and the job then fails naming it."""
    failed: list[str] = []
    slowest, slow_s, t0 = "", 0.0, clock()
    reads = ledger.warm_reads()
    for name, sql in reads:
        t = clock()
        try:
            ledger.warm_read(sql)
        except Exception as exc:
            log.error("keep_warm: %s: %s", name, exc)
            failed.append(name)
        if clock() - t > slow_s:
            slowest, slow_s = name, clock() - t
    if failed:
        raise RuntimeError(f"keep_warm: {len(failed)} of {len(reads)} reads failed: {', '.join(failed)}")
    return WarmRun(f"{len(reads)} reads, {clock() - t0:.1f} s (slowest {slowest} {slow_s:.1f} s)")


# ------------------------------------------------------------------ egress

EGRESS_JOB = "egress"
EGRESS_INTERVAL_S = 15 * 60
_EGRESS_CARRIED = False


class EgressRun:
    def __init__(self, note: str) -> None:
        self.job_note = note


def egress_job(*, send: Callable[[push.Message], Any] | None = None) -> EgressRun:
    """The day's database egress so far, in job_health (core/egress.py).
    Its first run in a process takes today's total from its own last note,
    so a restart does not reset the day. Past egress.ALERT_MB, one push a day."""
    global _EGRESS_CARRIED
    if not _EGRESS_CARRIED:
        egress.carry(ledger.job_note(EGRESS_JOB))
        _EGRESS_CARRIED = True
    # db/057: the day just closed (once, final), then today so far.
    closed = egress.take_closed()
    if closed is not None:
        ledger.egress_record_sample(closed.day, total_bytes=closed.total, carried_bytes=closed.carried,
                                    by_job=closed.by_job, final=True)
    day = egress.snapshot()
    ledger.egress_record_sample(day.day, total_bytes=day.total, carried_bytes=day.carried, by_job=day.by_job)
    if day.total > egress.ALERT_MB * egress.MB and not day.alerted:
        top = sorted(day.by_job.items(), key=lambda kv: -kv[1])[:3]
        sent = (send or _alert)(push.Message(
            kind="egress", title=f"Database egress: ~{day.total / egress.MB:.0f} MB today",
            body=(f"Over the {egress.ALERT_MB} MB/day budget (Supabase Free is ~165). Top: "
                  + ", ".join(f"{n} {b / egress.MB:.0f} MB" for n, b in top) + "."),
            deep_link="/settings/health", tag="egress"))
        if sent:
            egress.mark_alerted()
            day = egress.snapshot()
    return EgressRun(egress.day_note(day))


# ------------------------------------------------------------- health monitor

def _alert(message: push.Message) -> bool:
    """Send; True only if at least one device took it."""
    try:
        results = push.send(message)
    except push.PushError as exc:
        log.error("health alert not sent: %s", exc)
        return False
    return any(r.status in ("sent", "partial") for r in results)


#: Incident state for EXTERNAL rows, held by the monitor itself. Their
#: job_health.alert_state belongs to the process that writes the row (the
#: watchdog route uses it for "worker down"); sharing it would let one
#: incident close the other with the wrong message. None = not yet known in
#: this process (after a restart).
_external_alerted: dict[str, bool] = {}

#: An external stale alert sent within this window is adopted after a worker
#: restart instead of being pushed again.
EXTERNAL_REALERT_HOURS = 24


def _check_external(row: ledger.JobHealth) -> None:
    """A row kept by another process: alert when it stops reporting, once per
    incident, and once when it resumes. Never touches its alert_state."""
    stale_kind, resumed_kind = f"{row.job}_stale", f"{row.job}_resumed"
    alerted = _external_alerted.get(row.job)
    if alerted is None:
        # First pass in this process: adopt an incident alerted before a
        # restart rather than pushing it twice. If it already recovered, the
        # resumed push for it is lost with the restart; accepted.
        alerted = row.stale and ledger.notification_sent_since(stale_kind, EXTERNAL_REALERT_HOURS)
        _external_alerted[row.job] = alerted

    if row.stale and not alerted:
        if _alert(push.Message(
            kind=stale_kind,
            title=f"{row.job} is not reporting",
            body=(f"Nothing has called {row.job} on schedule. Until it resumes, "
                  "nothing outside Railway is watching the worker."),
            deep_link=HEALTH_LINK, tag=f"job-{row.job}",
        )):
            _external_alerted[row.job] = True
            log.warning("alerted: external %s stale", row.job)
    elif not row.stale and alerted:
        if _alert(push.Message(
            kind=resumed_kind,
            title=f"{row.job} reporting again",
            body=f"{row.job} is being called on schedule again.",
            deep_link=HEALTH_LINK, tag=f"job-{row.job}",
        )):
            _external_alerted[row.job] = False
            log.info("recovered: external %s", row.job)


#: When this worker booted (set by build_system_jobs). The monitor gives every
#: job a grace after it: no NEW stale alert until 2x the job's interval has
#: passed since max(last_ok_at, BOOT_AT) (owner, Nov 9). A 60 s job that
#: starts 90 s after boot (sports_live) was past 2x60 s from its last run in
#: the old process at the monitor's first pass, and pushed a false "needs
#: attention" + "Recovered" pair on every redeploy (notifications 1080-1085).
#: The grace counts from each job's OWN first run, boot + its start_delay_s
#: (START_DELAYS, set beside BOOT_AT): bets_live (60 s, first run at 180 s) was
#: past 2x60 s from the boot before it could have run, and pushed the same
#: false pair on each deploy of Dec 28.
BOOT_AT: datetime | None = None
START_DELAYS: dict[str, int] = {}


def check_health(scheduled: Iterable[str]) -> None:
    """One pass of the monitor over every job_health row this process answers for."""
    watched = set(scheduled)
    rows = (ledger.job_health_rows(boot_at=BOOT_AT, start_delays=START_DELAYS) if BOOT_AT is not None
            else ledger.job_health_rows())
    for row in rows:
        if row.job in EXTERNAL_JOBS:
            _check_external(row)
            continue
        if row.job not in watched:
            # A job that was alerting and is no longer scheduled at all (the
            # drill, once HEALTH_DRILL is unset): close the incident.
            if row.alert_state == "alerted" and _alert(push.Message(
                kind="job_health",
                title=f"Recovered: {row.job}",
                body=f"{row.job} is no longer scheduled. Alert closed.",
                deep_link=HEALTH_LINK,
                tag=f"job-{row.job}",
            )):
                ledger.set_job_alert_state(row.job, "ok")
            continue

        failing = row.consecutive_failures >= FAILURES_TO_ALERT
        # The monitor never judges its own staleness: if this line runs, the
        # monitor is running. Across a redeploy its row is legitimately old
        # (the old process stopped, the new one waits start_delay_s), which
        # used to push a false "needs attention" + "Recovered" pair on every
        # deploy. A monitor that has truly stopped can't report itself; the
        # external watchdog covers that. Its own failures still count.
        stale = row.stale and row.job != MONITOR
        unhealthy = failing or stale
        # The boot grace holds back a NEW stale alert only. An incident open
        # from before the restart recovers on `stale` itself, so a reboot can
        # never send a false "Recovered".
        stale_new = stale and (row.stale_since_boot is None or row.stale_since_boot)
        if (failing or stale_new) and row.alert_state == "ok" and ai.credit_note(row.last_error):
            # Failing for the Anthropic account's credit: core/ai.py sent the
            # one push for the outage; a "needs attention" per job would repeat it.
            continue
        if (failing or stale_new) and row.alert_state == "ok":
            why = (f"failed {row.consecutive_failures} times in a row"
                   if failing else "has not succeeded on schedule")
            body = f"{row.job} {why}."
            if row.last_error:
                body += f" Last error: {row.last_error}"
            if _alert(push.Message(kind="job_health", title=f"{row.job} needs attention",
                                   body=body[:240], deep_link=HEALTH_LINK, tag=f"job-{row.job}")):
                ledger.set_job_alert_state(row.job, "alerted")
                log.warning("alerted: %s", body)
        elif not unhealthy and row.alert_state == "alerted":
            if _alert(push.Message(kind="job_health", title=f"Recovered: {row.job}",
                                   body=f"{row.job} is running normally again.",
                                   deep_link=HEALTH_LINK, tag=f"job-{row.job}")):
                ledger.set_job_alert_state(row.job, "ok")
                log.info("recovered: %s", row.job)


# ------------------------------------------------------- summary backlog alert

BACKLOG_KIND = "feed_summary_backlog"
#: Only for the first pass with no monitor_alerts row (db/103): a push sent
#: within this many hours is adopted as the state, not repeated.
BACKLOG_REALERT_HOURS = 24


def check_summary_backlog() -> int:
    """The summarizer's backlog (owner, 2026-10-12): ONE push when more than
    BACKLOG_ALERT kept stories older than BACKLOG_MIN_AGE_H are unsummarized,
    re-armed once it falls back to BACKLOG_ALERT or fewer. The sent state
    lives in monitor_alerts (db/103; owner, 2026-12-03), so a redeploy never
    pushes it again: before, it was per process and adopted a push only
    within 24 h, and the redeploys of Nov 24, 25 and 30 re-pushed. Returns
    the count."""
    n = ledger.feed_summary_backlog(feed_summarize.BACKLOG_MIN_AGE_H, feed_summarize.MAX_ATTEMPTS)
    over = n > feed_summarize.BACKLOG_ALERT
    alerted = ledger.monitor_alert_state(BACKLOG_KIND)
    if alerted is None:
        alerted = over and ledger.notification_sent_since(BACKLOG_KIND, BACKLOG_REALERT_HOURS)
        ledger.monitor_alert_set(BACKLOG_KIND, alerted)
    if over and not alerted:
        if _alert(push.Message(
            kind=BACKLOG_KIND,
            title="Feed summaries are behind",
            body=(f"{n} stories older than {feed_summarize.BACKLOG_MIN_AGE_H} h have no summary yet. "
                  "Check feed_summarize on the health page (capped, or the AI budget)."),
            deep_link=HEALTH_LINK, tag="feed-backlog",
        )):
            ledger.monitor_alert_set(BACKLOG_KIND, True)
            log.warning("alerted: summary backlog %d", n)
    elif not over and alerted:
        ledger.monitor_alert_set(BACKLOG_KIND, False)
        log.info("summary backlog back to %d: alert re-armed", n)
    return n


def monitor_pass(scheduled: Iterable[str]) -> None:
    """The health monitor's minute: every job's health, then the backlog.
    First, once per process, the Anthropic credit outage's state (core/ai.py);
    a failed read is logged and retried next pass, never stopping the checks."""
    try:
        ai.credit_sync()
    except Exception as exc:
        log.error("credit state not read: %s", describe(exc))
    check_health(scheduled)
    check_summary_backlog()


# -------------------------------------------------------------------- db size

def check_db_size() -> None:
    total, tables = ledger.database_size()
    top = ", ".join(f"{name} {size / MB:.1f}" for name, size in tables[:5])
    log.info("database %.1f MB; largest (MB): %s", total / MB, top)
    for threshold in sorted(DB_SIZE_THRESHOLDS_MB, reverse=True):
        if total < threshold * MB:
            continue
        kind = f"db_size_{threshold}"
        if not ledger.notification_sent_since(kind, DB_SIZE_REALERT_HOURS):
            _alert(push.Message(
                kind=kind,
                title=f"Database at {total / MB:.0f} MB",
                body=f"Past the {threshold} MB mark of the 500 MB free tier. Largest: {top}.",
                deep_link=HEALTH_LINK,
                tag="db-size",
            ))
        break  # only the highest threshold crossed


# ------------------------------------------------------------------ job queue

#: kind -> handler(payload). Real handlers arrive with the features that need
#: them (slip parsing, Arm Me, Lookbook tagging...). 'noop' exists to test.
QueueHandler = Callable[[Mapping[str, Any]], None]
QUEUE_HANDLERS: dict[str, QueueHandler] = {
    "noop": lambda payload: None,
    # db/053: queued by the database after a title reaction, a shelf move or
    # a trailer reaction (one at a time, 60 s debounce).
    screening_recs.RERANK_KIND: lambda payload: screening_recs.rerank_job(payload) and None,
    # scripts/screening_test_push.py: a TEST release push, armed for 08:30.
    screening_recs.TEST_PUSH_KIND: lambda payload: screening_recs.test_release_push(payload) and None,
    # db/054: one Arsenal item's verification, queued by arsenal_pool_collect
    # and arsenal_pool. Its own job_health row and RSS / KB-read line.
    ledger.ARSENAL_VERIFY_KIND: lambda payload: run_tracked(
        replace(ARSENAL_VERIFY, fn=lambda: arsenal_verify.verify_job(payload))),
    # db/057: the outcome check over every unchecked ready reference, queued
    # when a batch's verification closes and by arsenal_pool. A control that
    # fails raises: job_health shows it, the queue retries, nothing drops.
    ledger.ARSENAL_OUTCOME_KIND: lambda payload: run_tracked(
        replace(ARSENAL_OUTCOME, fn=lambda: arsenal_outcome.outcome_job(payload))),
    # db/059: a saved Arm Me card, queued once by the save's trigger.
    ledger.ARSENAL_ARM_VERIFY_KIND: lambda payload: run_tracked(
        replace(ARSENAL_ARM_VERIFY, fn=lambda: arsenal_arm.arm_verify_job(payload))),
    # db/062: a title first marked finished, queued once ever by its trigger.
    ledger.ARSENAL_TITLE_HOOK_KIND: lambda payload: run_tracked(
        replace(ARSENAL_TITLE_HOOK, fn=lambda: arsenal_hook.hook_job(payload))),
    # db/076: one owner's combo request, queued once by its insert trigger.
    ledger.PRICE_COMBO_KIND: lambda payload: run_tracked(
        replace(PRICE_COMBO, fn=lambda: combo_job.price_job(payload))),
    # db/094: one owner's "bet $X to win $Y", queued once by its insert trigger.
    ledger.BUILD_PAYOUT_KIND: lambda payload: run_tracked(
        replace(BUILD_PAYOUT, fn=lambda: payout_job.build_job(payload))),
    # db/104: one owner's "Get Kalshi link", queued once by its insert trigger.
    ledger.KALSHI_COMBO_LINK_KIND: lambda payload: run_tracked(
        replace(KALSHI_COMBO_LINK, fn=lambda: combo_link_job.link_job(payload))),
    # db/096: one image the Fit Lab Shortcut sent, queued once by inbox_receive().
    ledger.VISION_DETECT_KIND: lambda payload: run_tracked(
        replace(VISION_DETECT, fn=lambda: fitlab_detect.detect_job(payload))),
    # db/100: Style DNA, queued by the database 20 minutes after the last real
    # change, at most 4 rebuilds a Chicago day (past that, 00:20 tomorrow).
    ledger.STYLE_DNA_KIND: lambda payload: run_tracked(
        replace(STYLE_DNA, fn=lambda: fitlab_style.build_job(payload))),
}


def backoff(attempt: int) -> timedelta:
    """Delay before retry number `attempt` + 1: 30 s, 60 s, 2 min, 4 min."""
    return QUEUE_BACKOFF_BASE * (2 ** (attempt - 1))


def poll_queue(handlers: Mapping[str, QueueHandler] = QUEUE_HANDLERS, *,
               clock: Callable[[], float] = time.monotonic) -> None:
    abandoned = ledger.queue_fail_exhausted()
    if abandoned:
        log.warning("job_queue: failed %d job(s) abandoned on their last attempt", abandoned)
    started = clock()
    for _ in range(QUEUE_BATCH):
        if clock() - started >= QUEUE_RUN_BUDGET_S:
            return  # the rest waits for the next tick (10 s)
        job = ledger.queue_claim()
        if job is None:
            return
        handler = handlers.get(job.kind)
        if handler is None:
            ledger.queue_fail(job.id, f"no handler for kind {job.kind!r}")
            log.error("job_queue #%d: no handler for %r", job.id, job.kind)
            continue
        try:
            handler(job.payload)
        except Exception as exc:
            detail = describe(exc)
            if ai.credit_cause(exc) is not None:
                # Not the job's failure: retried hourly, its attempt given back,
                # so an outage never strands a queued job (core/ai.py).
                ledger.queue_defer(job.id, ai.CREDIT_NOTE, QUEUE_CREDIT_DEFER)
                log.warning("job_queue #%d %s deferred %s: %s", job.id, job.kind, QUEUE_CREDIT_DEFER, ai.CREDIT_NOTE)
                continue
            if job.attempts >= ledger.QUEUE_MAX_ATTEMPTS:
                ledger.queue_fail(job.id, detail)
                log.error("job_queue #%d %s failed for good: %s", job.id, job.kind, detail)
            else:
                ledger.queue_retry(job.id, detail, backoff(job.attempts))
                log.warning("job_queue #%d %s attempt %d failed, retrying: %s",
                            job.id, job.kind, job.attempts, detail)
            continue
        ledger.queue_done(job.id)


# ---------------------------------------------------------------------- goals

#: A soft cap: the web allows an 11th weekly goal and warns about it.
WEEKLY_GOAL_CAP = 10
ROLLOVER_HORIZONS: tuple[ledger.RolloverHorizon, ...] = ("weekly", "monthly")
#: Far more ended periods than a real outage leaves behind. Reaching it means
#: the due list is not shrinking, which is a bug to surface, not to loop on.
ROLLOVER_MAX_STEPS = 200


def roll_over_goals() -> int:
    """Carry every ended period not yet rolled, oldest first, for both
    horizons. Returns goals carried. Carrying a period can make the next one
    due (its new rows are open), so this asks again after each carry."""
    total = 0
    for horizon in ROLLOVER_HORIZONS:
        for _ in range(ROLLOVER_MAX_STEPS):
            due = ledger.goal_periods_to_roll(horizon)
            if not due:
                break
            carried = ledger.carry_over_goals(horizon, due[0])
            if carried == 0:
                raise RuntimeError(
                    f"goals rollover: {horizon} {due[0]} is listed as due but nothing carried")
            log.info("goals: carried %d %s goal(s) from %s", carried, horizon, due[0])
            total += carried
        else:
            raise RuntimeError(
                f"goals rollover: {horizon} still has periods due after {ROLLOVER_MAX_STEPS} steps")
    return total


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def monday_message(counts: ledger.WeekGoalCounts) -> push.Message:
    slots = max(0, WEEKLY_GOAL_CAP - counts.held)
    return push.Message(
        kind="goals_monday",
        title="Set your week",
        body=f"{counts.carried_in} carried in. {_plural(slots, 'slot')} left.",
        deep_link=GOALS_LINK,
        tag="goals-week",
    )


def goals_monday_push() -> None:
    """Roll first (00:01 may have been missed; it is idempotent), then push.
    No device to push to raises, so the job records a failure."""
    roll_over_goals()
    push.send(monday_message(ledger.this_week_goal_counts()))


# -------------------------------------------------------------------- capital

def capital_span(first: date, today: date) -> tuple[date, date] | None:
    """The ended days a mode's history covers: its first day through
    yesterday (owner's timezone). None when its first day is today, because
    no day with data has ended yet."""
    yesterday = today - timedelta(days=1)
    return None if first > yesterday else (first, yesterday)


def snapshot_capital() -> dict[str, int]:
    """Snapshot every mode that has data, separately. Returns rows written
    per mode. Idempotent: days already snapshotted are skipped."""
    today = ledger.capital_local_today()
    written: dict[str, int] = {}
    for mode in ledger.CAPITAL_MODES:
        first = ledger.capital_first_day(mode)
        if first is None:
            continue  # no data in this mode: nothing to snapshot, no rows at all
        span = capital_span(first, today)
        written[mode] = 0 if span is None else ledger.write_capital_snapshots(mode, *span)
    if any(written.values()):
        log.info("capital: wrote %s", ", ".join(f"{m} {n}" for m, n in written.items()))
    return written


# ----------------------------------------------------------------------- feed

FEED_INTERVAL_S = 30 * 60

#: Run by feed_ingest_job, never by the scheduler (scheduled=False). The
#: trigger is required by SystemJob and unused. Tech's summaries come first
#: (owner, 2026-10-13: an official item is summarized in the cycle it was
#: found, before the Home and Sports backlog).
FEED_TECH_SUMMARIZE = SystemJob("feed_tech_summarize", FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                                feed_tech.tech_summarize_job, scheduled=False)
FEED_SUMMARIZE = SystemJob("feed_summarize", FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                           feed_summarize.summarize_job, scheduled=False)
#: Chained the same way: feed_score after feed_summarize, feed_why after it.
FEED_SCORE = SystemJob("feed_score", FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                       feed_profile_mod.score_new_job, scheduled=False)
FEED_WHY = SystemJob("feed_why", FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                     feed_why.why_job, scheduled=False)
#: Trailers (db/051): each new one matched to a TMDB title, first after ingest.
SCREENING_MATCH = SystemJob(screening_jobs.MATCH_JOB, FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                            screening_jobs.match_job, scheduled=False)
#: Repo stories' why-it-matters (db/049), right after feed_why in both chains.
FEED_REPO_WHY = SystemJob("feed_repo_why", FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                          feed_why.repo_why_job, scheduled=False)

# ------------------------------------------------------------------- arsenal
# db/054, workers/arsenal/ (docs/arsenal.md §4).

ARSENAL_COLLECT_S = 10 * 60
#: arsenal_pool's cadence (owner, 2026-11-02: refill when a category runs thin).
ARSENAL_POOL_S = 6 * 60 * 60
#: Run per queued item by the job_queue handler, never by the scheduler; a
#: pool runs weekly, so 8 days keeps it from reading stale between batches.
ARSENAL_VERIFY = SystemJob("arsenal_verify", 8 * 24 * 60 * 60, IntervalTrigger(days=8),
                           lambda: None, scheduled=False)
#: The same shape: run per queued outcome check (db/057), never scheduled.
ARSENAL_OUTCOME = SystemJob("arsenal_outcome", 8 * 24 * 60 * 60, IntervalTrigger(days=8),
                            lambda: None, scheduled=False)
#: Run per saved Arm Me card (db/059), never scheduled. Saves come when they
#: come, so a year's interval: the monitor watches its failures, not its gaps.
ARSENAL_ARM_VERIFY = SystemJob("arsenal_arm_verify", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                               lambda: None, scheduled=False)
#: Run per finished title (db/062), never scheduled: finishes are sporadic.
ARSENAL_TITLE_HOOK = SystemJob("arsenal_title_hook", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                               lambda: None, scheduled=False)
#: Run per owner combo request (db/076), never scheduled: requests are sporadic.
PRICE_COMBO = SystemJob("price_combo", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                        lambda: None, scheduled=False)
#: Run per owner payout request (db/094), never scheduled: requests are sporadic.
BUILD_PAYOUT = SystemJob("build_payout", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                         lambda: None, scheduled=False)
#: Run per owner "Get Kalshi link" tap (db/104), never scheduled: taps are sporadic.
KALSHI_COMBO_LINK = SystemJob("kalshi_combo_link", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                              lambda: None, scheduled=False)
#: Run per image the Fit Lab Shortcut sends (db/096), never scheduled: sends are sporadic.
VISION_DETECT = SystemJob("vision_detect", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                          lambda: None, scheduled=False)
#: Run per queued Style DNA rebuild (db/100), never scheduled: rebuilds follow saves.
STYLE_DNA = SystemJob("style_dna", 366 * 24 * 60 * 60, IntervalTrigger(days=366),
                      lambda: None, scheduled=False)


def _chain(*jobs: SystemJob) -> None:
    """Run each chained job in turn; one failing never stops the next. Each
    records its own outcome in job_health (run_tracked)."""
    for job in jobs:
        try:
            run_tracked(job)
        except Exception:
            pass  # recorded in job_health and logged by run_tracked


def feed_ingest_job() -> None:
    """Ingest, then summarize, score and write why-lines for whatever ingest
    produced, even if ingest failed partway (its stories so far are worth
    it). A chained failure is recorded in its own job_health row and does not
    mark ingest failed; an ingest failure still propagates."""
    try:
        feed_ingest.ingest_job()
    finally:
        _chain(SCREENING_MATCH, FEED_TECH_SUMMARIZE, FEED_SUMMARIZE, FEED_SCORE, FEED_WHY, FEED_REPO_WHY)


#: ESPN events -> Kalshi events (db/066; sports/kalshi_map.py). Chained
#: after every sports_schedule run, and on its own clock at 10:00, 16:00 and
#: 22:00 Chicago: every 6 h. Never at boot on its own: the boot schedule
#: run chains it once the schedule is fresh.
KALSHI_MAP = SystemJob(kalshi_map.JOB, kalshi_map.INTERVAL_S,
                       CronTrigger(hour="10,16,22", minute=0, timezone=OWNER_TZ),
                       kalshi_map.map_job, misfire_grace=3600, run_at_boot=False)


def sports_schedule_job() -> sports_jobs.SportsRun:
    """The schedule pull, then the Kalshi mapping, even if a league failed
    (its rows from earlier runs still map). A mapping failure is recorded in
    kalshi_map's own job_health row; a schedule failure still propagates."""
    try:
        return sports_jobs.schedule_job()
    finally:
        _chain(KALSHI_MAP)


def feed_profile_job() -> None:
    """Rebuild the profiles and rescore (skipped when built today), then the
    why-lines for whatever entered Home's top 8."""
    try:
        feed_profile_mod.profile_job()
    finally:
        _chain(FEED_WHY, FEED_REPO_WHY)


class PruneRun:
    def __init__(self, note: str) -> None:
        self.job_note = note


def feed_prune() -> PruneRun:
    """The prune, recorded in feed_prune_runs (db/061); the note is its totals."""
    counts = ledger.feed_prune()
    log.info("feed prune: %s", ", ".join(f"{k} {v}" for k, v in counts.items()))
    held = sum(h.get("stories", 0) for h in counts.held.values())
    return PruneRun(f"run {counts.run_id}: deleted "
                    + ", ".join(f"{t} {n}" for t, n in counts.deleted.items())
                    + f"; held {held} protected; embeddings cleared {counts['embeddings_cleared']}")


# ---------------------------------------------------------------------- drill

def health_drill() -> None:
    raise RuntimeError("health drill: this job fails on purpose (HEALTH_DRILL=true)")


# ------------------------------------------------------------------- registry

def brief_trigger() -> OrTrigger:
    """Every quarter-hour attempt from 06:15 to 09:30 (core/brief.retry_times)."""
    by_hour: dict[int, list[int]] = {}
    for t in brief.retry_times():
        by_hour.setdefault(t.hour, []).append(t.minute)
    return OrTrigger([
        CronTrigger(hour=h, minute=",".join(str(m) for m in ms), timezone=OWNER_TZ)
        for h, ms in sorted(by_hour.items())
    ])


def build_system_jobs(env: Mapping[str, str] = os.environ) -> list[SystemJob]:
    global BOOT_AT, START_DELAYS
    BOOT_AT = datetime.now(timezone.utc)
    jobs = [
        SystemJob("heartbeat", 60, IntervalTrigger(seconds=60), heartbeat),
        SystemJob("db_size", 24 * 60 * 60,
                  CronTrigger(hour=3, minute=0, timezone="America/Chicago"),
                  check_db_size, misfire_grace=3600),
        SystemJob("job_queue", QUEUE_EXPECTED_S, IntervalTrigger(seconds=QUEUE_TICK_S), poll_queue,
                  misfire_grace=QUEUE_TICK_S - 1),
        SystemJob(KEEP_WARM_JOB, KEEP_WARM_S, IntervalTrigger(seconds=KEEP_WARM_S), keep_warm, start_delay_s=30),
        SystemJob(EGRESS_JOB, EGRESS_INTERVAL_S, IntervalTrigger(seconds=EGRESS_INTERVAL_S), egress_job,
                  misfire_grace=600, start_delay_s=120),
        SystemJob("goals_rollover", WEEK_S,
                  OrTrigger([
                      CronTrigger(day_of_week="mon", hour=0, minute=1, timezone=OWNER_TZ),
                      CronTrigger(day=1, hour=0, minute=1, timezone=OWNER_TZ),
                  ]),
                  roll_over_goals, misfire_grace=3600),
        SystemJob("goals_monday_push", WEEK_S,
                  CronTrigger(day_of_week="mon", hour=7, minute=0, timezone=OWNER_TZ),
                  goals_monday_push, misfire_grace=3600, run_at_boot=False),
        SystemJob("capital_snapshot", 24 * 60 * 60,
                  CronTrigger(hour=0, minute=5, timezone=OWNER_TZ),
                  snapshot_capital, misfire_grace=3600),
        SystemJob("morning_brief", 24 * 60 * 60, brief_trigger(), brief.morning_brief_job, misfire_grace=600),
        SystemJob("morning_brief_push", 24 * 60 * 60,
                  CronTrigger(hour=brief.PUSH_AT.hour, minute=brief.PUSH_AT.minute, timezone=OWNER_TZ),
                  brief.morning_brief_push_job, misfire_grace=600),
        SystemJob("feed_ingest", FEED_INTERVAL_S, IntervalTrigger(seconds=FEED_INTERVAL_S),
                  feed_ingest_job, misfire_grace=600, start_delay_s=20),
        FEED_TECH_SUMMARIZE,
        FEED_SUMMARIZE,
        FEED_SCORE,
        SCREENING_MATCH,
        FEED_WHY,
        FEED_REPO_WHY,
        SystemJob("feed_profile", 24 * 60 * 60, CronTrigger(hour=4, minute=0, timezone=OWNER_TZ),
                  feed_profile_job, misfire_grace=3600, start_delay_s=60),
        # After feed_ingest's boot run has synced sources.toml (the
        # github-repos source) and feed_profile's (the tech profile).
        SystemJob(feed_repos.JOB_NAME, 24 * 60 * 60, CronTrigger(hour=7, minute=0, timezone=OWNER_TZ),
                  feed_repos.repos_job, misfire_grace=3600, start_delay_s=180),
        SystemJob(screening_jobs.REFRESH_JOB, 24 * 60 * 60, CronTrigger(hour=5, minute=30, timezone=OWNER_TZ),
                  screening_jobs.refresh_job, misfire_grace=3600, start_delay_s=240),
        # After feed_ingest's boot run has synced sources.toml (tmdb-videos).
        SystemJob(screening_recs.FULL_JOB, 24 * 60 * 60, CronTrigger(hour=4, minute=30, timezone=OWNER_TZ),
                  screening_recs.recs_job, misfire_grace=3600, start_delay_s=300),
        SystemJob(screening_recs.RELEASE_JOB, 24 * 60 * 60,
                  CronTrigger(hour=screening_recs.RELEASE_AT[0], minute=screening_recs.RELEASE_AT[1], timezone=OWNER_TZ),
                  screening_recs.release_push_job, misfire_grace=1800, start_delay_s=360),
        SystemJob("feed_prune", 24 * 60 * 60, CronTrigger(hour=3, minute=15, timezone=OWNER_TZ),
                  feed_prune, misfire_grace=3600, run_at_boot=False),
        SystemJob("arsenal_pool", ARSENAL_POOL_S, CronTrigger(hour="3,9,15,21", minute=30, timezone=OWNER_TZ),
                  arsenal_pool.pool_job, misfire_grace=3600, start_delay_s=420),
        SystemJob("arsenal_pool_collect", ARSENAL_COLLECT_S, IntervalTrigger(seconds=ARSENAL_COLLECT_S),
                  arsenal_collect.collect_job, misfire_grace=300, start_delay_s=450),
        # 05:30, then every 30 min to 21:30: a no-op once today has a drop;
        # the retries catch a drop deferred while a batch was open (drop.py).
        SystemJob("arsenal_drop", 24 * 60 * 60,
                  OrTrigger([CronTrigger(hour=5, minute=30, timezone=OWNER_TZ),
                             CronTrigger(hour="6-21", minute="0,30", timezone=OWNER_TZ)]),
                  arsenal_drop.drop_job, misfire_grace=1200, start_delay_s=480),
        ARSENAL_VERIFY,
        ARSENAL_OUTCOME,
        ARSENAL_ARM_VERIFY,
        # Saved Arm Me cards whose one verify job failed for good (arsenal/arm.py).
        SystemJob(arsenal_arm.SWEEP_JOB, arsenal_arm.SWEEP_S, IntervalTrigger(seconds=arsenal_arm.SWEEP_S),
                  arsenal_arm.sweep_job, misfire_grace=3600, start_delay_s=540),
        ARSENAL_TITLE_HOOK,
        # Hooks whose one job failed for good (arsenal/hook.py).
        SystemJob(arsenal_hook.SWEEP_JOB, arsenal_hook.SWEEP_S, IntervalTrigger(seconds=arsenal_hook.SWEEP_S),
                  arsenal_hook.sweep_job, misfire_grace=3600, start_delay_s=660),
        # The sports data layer (db/065). The schedule run fills the cache the
        # live job plans from, so the live job is idle until it has run.
        SystemJob(sports_jobs.SCHEDULE_JOB, 24 * 60 * 60, CronTrigger(hour=4, minute=0, timezone=OWNER_TZ),
                  sports_schedule_job, misfire_grace=3600, start_delay_s=30),
        SystemJob(sports_jobs.LIVE_JOB, sports_jobs.LIVE_INTERVAL_S,
                  IntervalTrigger(seconds=sports_jobs.LIVE_INTERVAL_S),
                  sports_jobs.live_job, start_delay_s=90),
        KALSHI_MAP,
        # The Kalshi board (db/071). After the boot schedule run (30 s), so
        # kalshi_map's links exist for the first pull's link step.
        SystemJob(kalshi_board.FULL_JOB, kalshi_board.FULL_INTERVAL_S,
                  CronTrigger(hour="9,15", minute=30, timezone=OWNER_TZ),
                  kalshi_board.full_job, misfire_grace=3600, start_delay_s=150),
        SystemJob(kalshi_board.REFRESH_JOB, kalshi_board.REFRESH_INTERVAL_S,
                  IntervalTrigger(seconds=kalshi_board.REFRESH_INTERVAL_S),
                  kalshi_board.refresh_job, misfire_grace=600, start_delay_s=600),
        # My Bets (db/110): the owner's own account, view-only.
        SystemJob(kalshi_account.JOB, kalshi_account.INTERVAL_S, IntervalTrigger(seconds=kalshi_account.INTERVAL_S),
                  kalshi_account.account_job, misfire_grace=120, start_delay_s=120),
        # What the open bets are worth now (db/112): Kalshi's public prices.
        SystemJob(bets_live.JOB, bets_live.INTERVAL_S, IntervalTrigger(seconds=bets_live.INTERVAL_S),
                  bets_live.live_job, misfire_grace=30, start_delay_s=180),
        # The consensus engine (db/073; consensus/job.py): 10:15 and 16:15
        # Chicago. Never at boot: a redeploy must not spend Odds API credits.
        SystemJob(consensus_job.JOB, consensus_job.INTERVAL_S,
                  CronTrigger(hour="10,16", minute=15, timezone=OWNER_TZ),
                  consensus_job.consensus_job, misfire_grace=1800, run_at_boot=False),
        # Combo pricing (db/076): one job_health row for every request, and the
        # 7-day prune of requests and their quotes at 03:20 Chicago.
        PRICE_COMBO,
        SystemJob("combo_prune", 24 * 60 * 60, CronTrigger(hour=3, minute=20, timezone=OWNER_TZ),
                  combo_job.prune_job, misfire_grace=3600, run_at_boot=False),
        # "Bet $X to win $Y" (db/094): one job_health row for every request, and
        # the 7-day prune of requests and their answers at 03:25 Chicago.
        BUILD_PAYOUT,
        SystemJob("payout_prune", 24 * 60 * 60, CronTrigger(hour=3, minute=25, timezone=OWNER_TZ),
                  payout_job.prune_job, misfire_grace=3600, run_at_boot=False),
        # Kalshi combo links (db/104): one job_health row for every "Get Kalshi link".
        KALSHI_COMBO_LINK,
        # Fit Lab's vision service (db/096): one job_health row for every inbox image.
        VISION_DETECT,
        # Fit Lab 6.5 (db/100): one job_health row for every Style DNA rebuild.
        STYLE_DNA,
        # M5's board_snapshot (db/084) took its 28 snapshots (Nov 19-Dec 3) and is gone:
        # exported, checked and dropped by db/102 (docs/research/m5_dec3_plan.md).
        # The parlay slot's shared re-quote (owner, Nov 20): :33, never at boot; a
        # re-quote that cannot start by :38 does not run (the slot is then empty, `fresh`).
        SystemJob(parlay_slot.JOB, parlay_slot.INTERVAL_S,
                  CronTrigger(hour="10,16", minute=parlay_slot.REQUOTE_MINUTE, timezone=OWNER_TZ),
                  parlay_slot.requote_job, misfire_grace=parlay_slot.MISFIRE_GRACE_S, run_at_boot=False),
        # Its quotes dropped once the tiers have committed, and the heap released (owner, Nov 30).
        SystemJob(parlay_slot.DROP_JOB, parlay_slot.INTERVAL_S,
                  CronTrigger(hour="10,16", minute=parlay_slot.DROP_MINUTE, timezone=OWNER_TZ),
                  parlay_slot.drop_job, misfire_grace=1800, run_at_boot=False),
        # The Parlays page (Phase 4.5): legs' display fields before the board prunes
        # them, and one push per ticket that hits (docs/parlays_page.md).
        SystemJob(parlay_watch.CAPTURE_JOB, parlay_watch.CAPTURE_INTERVAL_S,
                  IntervalTrigger(seconds=parlay_watch.CAPTURE_INTERVAL_S), parlay_watch.capture_job),
        SystemJob(parlay_watch.HIT_JOB, parlay_watch.HIT_INTERVAL_S,
                  IntervalTrigger(seconds=parlay_watch.HIT_INTERVAL_S), parlay_watch.hit_push_job),
        # One push per slot once its tickets are made (owner, Dec 3).
        SystemJob(parlay_watch.READY_JOB, parlay_watch.READY_INTERVAL_S,
                  IntervalTrigger(seconds=parlay_watch.READY_INTERVAL_S), parlay_watch.ready_push_job),
    ]
    if env.get("HEALTH_DRILL", "").strip().lower() == "true":
        log.warning("HEALTH_DRILL=true: scheduling health_drill, which always fails")
        jobs.append(SystemJob("health_drill", 60, IntervalTrigger(seconds=60), health_drill))
    # The monitor watches every job above, including itself.
    names = [j.name for j in jobs] + [MONITOR]
    jobs.append(SystemJob(MONITOR, 60, IntervalTrigger(seconds=60),
                          lambda: monitor_pass(names), start_delay_s=90))
    START_DELAYS = {j.name: j.start_delay_s for j in jobs}
    return jobs
