"""All database access lives here. If SQL appears anywhere else, that's a bug.

Deliberately thin and boring. Every write an agent makes goes through one of
these functions, which is what lets us guarantee shape and keep the Supabase
switch to a single environment variable.

Two rules this module exists to enforce:

1.  **The database sets `committed_at`.** No function here accepts it. There is
    no backdating path, not even an accidental one.
2.  **Core never computes an outcome.** `add_resolution` persists the outcome
    and pnl the adapter decided on. A paper position marks to market, a prop
    pays a multiplier, an event contract settles at par — that arithmetic is
    domain knowledge and lives in the adapter's `resolve()`. If this module
    ever grows an `if kind == ...`, the abstraction has failed.
3.  **Test rows never reach a track record.** Commitments and events cannot be
    deleted, so harness agents are quarantined by `agents.is_test` instead.
    Any read that computes a score must include `TRACK_RECORD_FILTER`.

Numerics are `Decimal` end to end. Floats are accepted and converted via
`str()` so 0.1 stays 0.1, but prefer passing `Decimal` from the caller.
"""

from __future__ import annotations

from array import array
from contextlib import contextmanager
import logging
import os
import re
import struct
import time
import weakref
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Callable, Final, Iterator, Literal, Mapping, Sequence

import psycopg
from psycopg.adapt import Loader
from psycopg.pq import Format
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

from core import egress

log = logging.getLogger("valemont.ledger")

__all__ = [
    "Leg",
    "LegOutcome",
    "Commitment",
    "PendingCommitment",
    "LedgerError",
    "TRACK_RECORD_FILTER",
    "agent_id",
    "agent_is_test",
    "ClockSample",
    "measure_clock",
    "start_run",
    "end_run",
    "commit",
    "add_resolution",
    "emit_event",
    "record_resolution_attempt",
    "due_for_resolution",
    "open_commitments",
    "Factor",
    "ClosingSnapshot",
    "add_closing_snapshot",
    "record_selection",
    "due_for_capture",
    "ModelVersion",
    "record_model_version",
    "latest_model_version",
    "register_preregistration",
    "preregistration_stamp",
    "PushSubscription",
    "active_push_subscriptions",
    "record_notification",
    "finish_notification",
    "mark_push_delivered",
    "mark_push_failed",
    "notification_sent_since",
    "notification_sent_this_month",
    "record_ai_usage",
    "ai_spend_month_to_date",
    "JobHealth",
    "job_register",
    "job_started",
    "job_succeeded",
    "job_failed",
    "job_health_rows",
    "set_job_alert_state",
    "database_size",
    "QueuedJob",
    "queue_claim",
    "queue_done",
    "queue_retry",
    "queue_fail",
    "queue_fail_exhausted",
    "WeekGoalCounts",
    "owner_id",
    "carry_over_goals",
    "goal_periods_to_roll",
    "add_goal",
    "this_week_goal_counts",
    "CAPITAL_MODES",
    "capital_local_today",
    "capital_first_day",
    "write_capital_snapshots",
    "BriefSection",
    "BriefRow",
    "brief_sections",
    "context_snapshot",
    "owner_local_now",
    "latest_brief",
    "insert_brief",
    "brief_cost",
    "brief_generation_lock",
    "brief_delivered",
    "deliver_brief_once",
    "close_pool",
]


# ---------------------------------------------------------------------------
# Vocabulary — mirrors the CHECK constraints in db/001_schema.sql. Kept as
# Literals so a typo is a type error here rather than a 3am exception there.
# ---------------------------------------------------------------------------

Kind = Literal["paper_position", "prop_slip", "event_contract"]
Direction = Literal["over", "under", "long", "short", "yes", "no"]
#: `settled` = the venue paid out a value strictly between 0 and 1 — a tie at
#: $0.50, or Kalshi's "last fair price" for a long postponement or an inactive
#: prop player (db/008). Not a push (no stake came back) and never a void.
LegResult = Literal["hit", "miss", "push", "void", "settled"]
Outcome = Literal["hit", "miss", "partial", "push", "void"]
RunStatus = Literal["ok", "error"]
EventKind = Literal[
    "woke",
    "observing",
    "thesis",
    "committed",
    "slate_committed",
    "idle",
    "resolving",
    "resolved",
    "deferred",
    "voided",
    "capturing",
    "captured",
    "close_missed",
    "selected",
    "gate_evaluated",
    "error",
    # A by-hand regeneration of stored output (record_regeneration; owner,
    # 2026-10-20: the 02:13 UTC Oct 15 repo why re-run left no trace).
    "regenerated",
]

#: What an attempt came to. `deferred` and `error` produced no answer and count
#: against the bounded-defer budget. `answered` is the attempt that produced
#: the resolution or snapshot, written in the same transaction as it (db/025).
AttemptResult = Literal["deferred", "error", "answered"]

#: Which sweep an attempt belongs to. Capture and resolution share the counter
#: because they share the bounded-retry discipline exactly.
AttemptPurpose = Literal["resolve", "capture"]

#: Anything numeric a caller may hand us for a NUMERIC column.
Numeric = Decimal | int | float | str


class LedgerError(RuntimeError):
    """Raised when the ledger is asked for something that cannot exist."""


#: Every query that computes a track record — hit rate, running pnl, calibration,
#: anything the chief of staff reports — MUST include this predicate, with
#: `agents` joined as `a`. Harness agents write real rows that cannot be
#: deleted (the append-only triggers see to that), so they are filtered at read
#: time or not at all. This is a constant rather than a comment so that a
#: future scoring query has something to reach for instead of remembering.
TRACK_RECORD_FILTER: Final = "a.is_test = false"


# ---------------------------------------------------------------------------
# Shapes
# ---------------------------------------------------------------------------

@dataclass(frozen=True, slots=True)
class Leg:
    """One leg, as it stands at commit time. Frozen here and in the database.

    The same five fields carry all four domains:

        paper position   line = entry price    direction = long | short
        prop leg         line = the prop line  direction = over | under
        event contract   line = entry price    direction = yes  | no

    `line` is always in the units the outcome will be measured in, so
    ``actual - line`` is meaningful without knowing the domain. Event-contract
    prices are decimal probability (0.34), never cents.
    """

    subject: str                        # 'BTC-USD', 'NVDA', 'Ja Morant', ticker
    market: str                         # 'spot_long', 'points_over', ...
    line: Numeric | None = None
    direction: Direction | None = None
    size: Numeric | None = None


@dataclass(frozen=True, slots=True)
class Factor:
    """One named, signed adjustment making up a thesis.

    The unit of self-calibration. Each commitment carries the factors that
    produced it, so the ledger can later answer "when `injury` fired, did those
    commitments beat the close?" — and a factor that never earns its keep gets
    cut on evidence rather than on taste.

    `name` is snake_case, enforced by a CHECK in the database. Free text would
    let `injury`, `injuries` and `Injury` fragment into three factors, and every
    average would then be computed over a third of the evidence.

    `value` is signed and in the same units as the market price, so a
    probability market's factors sum meaningfully against `clv`.

    `leg_index` of None applies the factor to the whole commitment; otherwise
    to that one leg — a six-leg slip with one hurt player needs the difference.
    """

    name: str
    value: Numeric
    leg_index: int | None = None
    detail: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class ClosingSnapshot:
    """The third observation, as the database recorded it."""

    id: int
    commitment_id: int
    captured_at: datetime
    status: Literal["captured", "missed"]
    clv: Decimal | None = None
    clv_pct: Decimal | None = None
    #: How late the captured "close" actually is, in seconds. Set by the
    #: database trigger, never by application code — a worker computing it from
    #: its own clock would write a wrong lag on a skewed container, and a wrong
    #: lag is worse than none because it would be trusted.
    capture_lag_seconds: Decimal | None = None


@dataclass(frozen=True, slots=True)
class LegOutcome:
    """What actually happened to one leg. Written exactly once, by `resolve()`.

    `leg_index` is 0-based and matches the order the legs were passed to
    `commit()`.
    """

    leg_index: int
    outcome: LegResult
    actual: Numeric | None = None


@dataclass(frozen=True, slots=True)
class Commitment:
    """A commitment as the database recorded it.

    `committed_at` comes back from the database rather than going in. That is
    the whole point.
    """

    id: int
    committed_at: datetime
    resolves_after: datetime


@dataclass(frozen=True, slots=True)
class PendingCommitment:
    """A commitment that is due and has no resolution row yet.

    Carries everything an adapter's `resolve()` needs to decide the outcome
    without reaching for the database itself.
    """

    id: int
    agent_id: int
    agent_slug: str
    #: True when this came from a harness agent. Carried on the row rather than
    #: left implicit so no consumer can average it in without having seen it.
    is_test: bool
    kind: Kind
    thesis: str
    confidence: Decimal | None
    payload: dict[str, Any]
    committed_at: datetime
    resolves_after: datetime
    legs: tuple[Leg, ...]

    #: When this market's opinion becomes final, or None when the domain has no
    #: meaningful close. Read as "earliest moment worth looking", not "look at
    #: exactly this" — see db/004 and `BaseAgent.capture_close`.
    closes_at: datetime | None = None

    #: How many times `resolve()` has already declined to answer for this one.
    #: Feeds the bounded-defer policy in `core.agent`.
    attempts: int = 0
    #: How far past `resolves_after` we are, by the *database* clock. Measured
    #: server-side on purpose: the patience threshold must not depend on a
    #: worker's clock being right.
    overdue_by: timedelta = timedelta(0)


# ---------------------------------------------------------------------------
# Connection pool — one per process, opened on first use.
# ---------------------------------------------------------------------------

_MIN_SIZE: Final = 1
_MAX_SIZE: Final = 4

_POOL: ConnectionPool | None = None


def _pool() -> ConnectionPool:
    global _POOL
    if _POOL is None:
        url = os.getenv("DATABASE_URL")
        if not url:
            raise LedgerError(
                "DATABASE_URL is not set. Copy .env.example to .env and fill "
                "in the Supabase Session pooler string (port 5432)."
            )
        # open=False then .open() — psycopg_pool deprecates opening inside the
        # constructor. wait=True means an unreachable database fails loudly
        # here, not at the first write in the middle of the night.
        pool = ConnectionPool(
            url,
            min_size=_MIN_SIZE,
            max_size=_MAX_SIZE,
            open=False,
            # Every read is metered (core/egress.py; owner, 2026-10-15).
            kwargs={"application_name": "valemont-agents", "cursor_factory": egress.MeteredCursor},
        )
        pool.open(wait=True, timeout=30.0)
        _POOL = pool
    return _POOL


def close_pool() -> None:
    """Shut the pool down. Called by the orchestrator on SIGTERM."""
    global _POOL
    if _POOL is not None:
        _POOL.close()
        _POOL = None


def _num(value: Numeric | None) -> Decimal | None:
    """Coerce to Decimal without routing through binary float."""
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    return Decimal(str(value))


# ---------------------------------------------------------------------------
# Agents
# ---------------------------------------------------------------------------

_AGENTS: dict[str, tuple[int, bool, bool]] = {}


def _agent(slug: str) -> tuple[int, bool, bool]:
    """(id, is_test, enabled) for a slug. Cached; the roster does not change at runtime."""
    cached = _AGENTS.get(slug)
    if cached is not None:
        return cached

    with _pool().connection() as conn:
        row = conn.execute(
            "SELECT id, is_test, enabled FROM agents WHERE slug = %s", (slug,)
        ).fetchone()

    if row is None:
        raise LedgerError(
            f"No agent registered with slug {slug!r}. Add it to the agents "
            f"table via a numbered migration in db/, not by hand."
        )
    _AGENTS[slug] = (row[0], row[1], row[2])
    return _AGENTS[slug]


def agent_id(slug: str) -> int:
    """Resolve an agent slug to its id."""
    return _agent(slug)[0]


def agent_is_test(slug: str) -> bool:
    """Whether this agent's rows are quarantined from the track record.

    Exists so a harness can refuse to run against a real agent. Test rows
    cannot be deleted, so pointing the fake agent at `crypto` by accident
    would permanently contaminate the record — the check has to happen before
    the first write, not after.
    """
    return _agent(slug)[1]


def agent_enabled(slug: str) -> bool:
    """Whether the database permits this agent to be scheduled.

    One of two gates; the orchestrator requires both (a `Registration` in code,
    and this flag). Read once at boot and cached with the rest of the roster,
    so flipping it in the database takes effect on the next worker restart,
    not mid-run.
    """
    return _agent(slug)[2]


# ---------------------------------------------------------------------------
# Runs — one row per agent wake-up.
# ---------------------------------------------------------------------------

@dataclass(frozen=True, slots=True)
class ClockSample:
    """The worker-to-database clock offset, measured once per tick.

    `offset_ms` = database time − worker time at the midpoint of a timed
    `SELECT clock_timestamp()` round trip. Positive means the database clock
    is ahead. Uncertainty is ± `rtt_ms` / 2. A worker timestamp `w`
    corresponds to roughly `w + offset_ms` on the database's clock. That
    figure is an **estimate**, and is always labelled one: worker time is
    never presented as database time.
    """

    offset_ms: Decimal
    rtt_ms: Decimal
    worker_mid: datetime
    db_time: datetime

    def to_db_estimate(self, worker_time: datetime) -> datetime:
        return worker_time + timedelta(milliseconds=float(self.offset_ms))


def measure_clock() -> ClockSample:
    """`clock_timestamp()`, not `now()`: `now()` is frozen at transaction
    start. In this fresh, one-statement transaction the two agree to
    microseconds, but clock_timestamp() is the reading taken in flight."""
    with _pool().connection() as conn:
        t0 = time.time()
        row = conn.execute("SELECT clock_timestamp()").fetchone()
        t1 = time.time()
    assert row is not None
    db_time: datetime = row[0]
    worker_mid = datetime.fromtimestamp((t0 + t1) / 2, timezone.utc)
    offset = Decimal(str(round((db_time - worker_mid).total_seconds() * 1000, 3)))
    rtt = Decimal(str(round((t1 - t0) * 1000, 3)))
    return ClockSample(offset_ms=offset, rtt_ms=rtt, worker_mid=worker_mid, db_time=db_time)


def start_run(agent_id: int, notes: str | None = None, clock: ClockSample | None = None) -> int:
    """Open a run. `started_at` is the database's now(), as everything is.

    `clock`, when given, is stored on the row (db/016). If db/016 is not
    pasted yet, the run still opens without it and the omission is logged
    at ERROR. A worker that cannot start runs records nothing at all, which
    is worse than a run missing its clock reading.
    """
    if clock is not None:
        try:
            with _pool().connection() as conn:
                row = conn.execute(
                    """
                    INSERT INTO runs (agent_id, status, notes, clock_offset_ms, clock_rtt_ms)
                    VALUES (%s, 'running', %s, %s, %s)
                    RETURNING id
                    """,
                    (agent_id, notes, clock.offset_ms, clock.rtt_ms),
                ).fetchone()
            assert row is not None
            return row[0]
        except psycopg.errors.UndefinedColumn:
            log.error("runs has no clock columns — paste db/016; clock offset NOT stored on this run")
    with _pool().connection() as conn:
        row = conn.execute(
            """
            INSERT INTO runs (agent_id, status, notes)
            VALUES (%s, 'running', %s)
            RETURNING id
            """,
            (agent_id, notes),
        ).fetchone()
    assert row is not None
    return row[0]


def end_run(
    run_id: int,
    status: RunStatus,
    error: str | None = None,
    notes: str | None = None,
) -> None:
    """Close a run.

    `runs` is mutable on purpose — it is bookkeeping, not a commitment. The
    append-only guarantee covers `commitments` and `events`, where it matters.

    `notes` is only overwritten when a value is supplied, so a note left at
    `start_run` survives.
    """
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE runs
               SET status   = %s,
                   ended_at = now(),
                   error    = %s,
                   notes    = COALESCE(%s, notes)
             WHERE id = %s
            """,
            (status, error, notes, run_id),
        )


# ---------------------------------------------------------------------------
# Commitments — the core write. Commitment and legs land together or not at all.
# ---------------------------------------------------------------------------

def commit(
    *,
    agent_id: int,
    run_id: int,
    kind: Kind,
    thesis: str,
    payload: dict[str, Any],
    resolves_after: datetime,
    legs: Sequence[Leg],
    confidence: Numeric | None = None,
    closes_at: datetime | None = None,
    factors: Sequence[Factor] = (),
) -> Commitment:
    """Write a commitment, its legs and its factors in ONE transaction.

    There is deliberately no `committed_at` parameter. The database stamps it
    and hands it back. A half-written commitment — a thesis with no legs, or
    legs with no parent — would be a corrupt track record, so both inserts
    share a transaction and roll back together.

    `resolves_after` must be an aware datetime in the future. The
    `resolves_in_future` CHECK rejects anything else, surfacing as a loud
    psycopg error rather than a silently backdated row.

    Raises:
        LedgerError: if `legs` is empty or `resolves_after` is naive.
    """
    if not legs:
        raise LedgerError(
            "A commitment with no legs is not a commitment. Even a single "
            "paper position is one leg."
        )
    if resolves_after.tzinfo is None:
        raise LedgerError(
            "resolves_after must be timezone-aware. Four agents span crypto, "
            "US market hours, game slates and event settlement — naive "
            "timestamps will burn us."
        )
    if closes_at is not None and closes_at.tzinfo is None:
        raise LedgerError("closes_at must be timezone-aware.")

    with _pool().connection() as conn, conn.cursor() as cur:
        row = cur.execute(
            """
            INSERT INTO commitments
                (agent_id, run_id, kind, thesis, confidence,
                 payload, resolves_after, closes_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, committed_at, resolves_after
            """,
            (
                agent_id,
                run_id,
                kind,
                thesis,
                _num(confidence),
                Jsonb(payload),
                resolves_after,
                closes_at,
            ),
        ).fetchone()
        assert row is not None
        commitment_id: int = row[0]

        if factors:
            # Same transaction as the commitment: a thesis whose attribution
            # landed separately could be half-recorded, and a factor written
            # after the fact is exactly the revision §2 forbids.
            cur.executemany(
                """
                INSERT INTO commitment_factors
                    (commitment_id, leg_index, name, value, detail)
                VALUES (%s, %s, %s, %s, %s)
                """,
                [
                    (
                        commitment_id,
                        factor.leg_index,
                        factor.name,
                        _num(factor.value),
                        Jsonb(factor.detail or {}),
                    )
                    for factor in factors
                ],
            )

        cur.executemany(
            """
            INSERT INTO legs
                (commitment_id, leg_index, subject, market,
                 line, direction, size)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            """,
            [
                (
                    commitment_id,
                    index,
                    leg.subject,
                    leg.market,
                    _num(leg.line),
                    leg.direction,
                    _num(leg.size),
                )
                for index, leg in enumerate(legs)
            ],
        )

    return Commitment(id=row[0], committed_at=row[1], resolves_after=row[2])


# ---------------------------------------------------------------------------
# Resolutions — written after the fact. Never edits the commitment.
# ---------------------------------------------------------------------------

def add_resolution(
    *,
    commitment_id: int,
    outcome: Outcome,
    leg_outcomes: Sequence[LegOutcome],
    pnl: Numeric | None = None,
    detail: dict[str, Any] | None = None,
    attempt: AttemptResult | None = "answered",
    attempt_reason: str | None = None,
) -> int:
    """Record what happened. One transaction: the attempt, leg outcomes, then
    the seal.

    **The attempt is part of the answer (db/024, db/025).** A resolution
    answers a `resolve()` call, so by default the `'resolve'` attempt that
    produced it is written first, in the same transaction. That is what lets
    db/024's trigger stay strict without special cases: an adapter that
    returns a void on its very first look has that look on record, and the
    void is accepted. Pass ``attempt=None`` only when nothing was asked —
    core's abandonment of an exhausted budget — so that void must stand on
    the attempts already recorded, which is exactly what db/024 checks.

    `outcome` and `pnl` are the adapter's verdict, persisted as given. This
    function does not know what a hit is — see the module docstring.

    **The pnl contract (CLAUDE.md §9 — binding).** `pnl` is *return on declared
    risk*, a dimensionless decimal — an R-multiple::

        pnl = (proceeds - capital_at_risk) / capital_at_risk
        capital_at_risk = |entry - invalidation| × size

    **Every commitment declares an invalidation level at commit time**, every
    domain, every direction. The denominator is the distance to what the agent
    said would prove it wrong — not notional, not a margin number, and never
    a worst case the instrument merely permits. §9 is §2 applied to risk:
    declare what would refute you, before you find out.

    Not dollars. Not a payout multiplier. Not a percentage — ``0.05``, never
    ``5``.

    ============  ==================================================
    ``-1.0``      the stop was hit and the thesis was fully wrong.
                  Means exactly that in every domain. No clamp, no
                  special case — the denominator makes it true
    ``+2.5``      two and a half times the declared risk
    ``0``         push, or a void that returned the stake — write
                  ``0``, not ``None``
    ``None``      not scored: the return never became computable, or
                  no invalidation was declared. Never a break-even
    ============  ==================================================

    Long and short are the same expression with a sign, which is the point:
    ``(exit-entry)/(entry-stop)`` and ``(entry-exit)/(stop-entry)``. A prop's
    stake and an event contract's price are stops at zero — structural, not
    chosen — so those two shapes were always R-multiples already.

    Two obligations on the caller:

    *   **Bound the stop.** A denominator the agent picks is one it could
        shrink to inflate its own multiple. `core.agent.declared_risk()`
        enforces §9.0's band and raises rather than record ``+500R``.
    *   **Truncate the exit at the stop** when the stop was hit during the
        holding period (§9.1), or a position that blew through it records
        ``-2.5`` and breaks the floor. That is modeling the declared exit,
        not clamping.

    Normalizing throws away position size on purpose. Put the domain-native
    figures in `detail` so nothing is lost and a size-weighted metric stays
    reconstructible later::

        detail={"unit": "usd", "entry": 60000, "invalidation": 58200,
                "exit": 61800, "capital_at_risk": 1800.00,
                "proceeds": 3600.00, "stop_hit": False,
                "fill": "assumed_at_stop"}

    `core.agent.directional_return()` does the arithmetic for a long or a
    short; `return_on_risk()` is the primitive underneath.

    Legs are writable exactly once (`legs_frozen`), and the resolution's timing
    is checked against `resolves_after` (`resolutions_timing`). Both surface as
    loud psycopg errors, which is the behaviour we want: a second resolution
    attempt should fail, not overwrite.

    Returns:
        The new resolution row's id.
    """
    with _pool().connection() as conn, conn.cursor() as cur:
        if attempt is not None:
            _insert_attempt(cur, commitment_id, attempt, attempt_reason, "resolve")
        if leg_outcomes:
            cur.executemany(
                """
                UPDATE legs
                   SET actual = %s, outcome = %s
                 WHERE commitment_id = %s AND leg_index = %s
                """,
                [
                    (_num(lo.actual), lo.outcome, commitment_id, lo.leg_index)
                    for lo in leg_outcomes
                ],
            )
            if cur.rowcount == 0:
                raise LedgerError(
                    f"Commitment {commitment_id} has no leg matching the "
                    f"outcomes supplied. leg_index is 0-based and must match "
                    f"the order passed to commit()."
                )

        # The resolution row goes last: it is the marker that says this
        # commitment is sealed. resolved_at defaults to now().
        row = cur.execute(
            """
            INSERT INTO resolutions (commitment_id, outcome, pnl, detail)
            VALUES (%s, %s, %s, %s)
            RETURNING id
            """,
            (commitment_id, outcome, _num(pnl), Jsonb(detail or {})),
        ).fetchone()

    assert row is not None
    return row[0]


# ---------------------------------------------------------------------------
# Events — the activity stream. Build the stream first, the visuals last.
# ---------------------------------------------------------------------------

def emit_event(
    kind: EventKind,
    message: str | None = None,
    *,
    agent_id: int | None = None,
    run_id: int | None = None,
    detail: dict[str, Any] | None = None,
) -> None:
    """Append one row to the activity stream.

    Emission is core's job — `BaseAgent` calls this at each transition and
    adapters never do. Returns nothing on purpose: nothing downstream should
    need an event's id.
    """
    with _pool().connection() as conn:
        conn.execute(
            """
            INSERT INTO events (agent_id, run_id, kind, message, detail)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (agent_id, run_id, kind, message, Jsonb(detail or {})),
        )


@dataclass(frozen=True)
class Regenerated:
    """One item a by-hand regeneration replaced: its id and the kind of
    output before and after (e.g. 'concrete' -> 'general')."""
    id: int
    old: str
    new: str


def record_regeneration(what: str, changes: Sequence[Regenerated], *, how: str) -> None:
    """THE GUARD (owner, 2026-10-20): every script path that regenerates
    stored output writes one 'regenerated' event naming what, which ids, and
    each id's old -> new kind, and how it was run. The 02:13 UTC Oct 15 repo
    why re-run overwrote 7 good lines and left no record of who ran it."""
    emit_event("regenerated", f"{what}: {len(changes)} regenerated ({how})",
               detail={"what": what, "how": how, "ids": [c.id for c in changes],
                       "changes": [{"id": c.id, "old": c.old, "new": c.new} for c in changes]})


# ---------------------------------------------------------------------------
# Resolution attempts — the bounded-defer counter.
# ---------------------------------------------------------------------------

def add_closing_snapshot(
    *,
    commitment_id: int,
    entry_price: Numeric | None = None,
    close_price: Numeric | None = None,
    clv: Numeric | None = None,
    clv_pct: Numeric | None = None,
    status: Literal["captured", "missed"] = "captured",
    reason: str | None = None,
    detail: dict[str, Any] | None = None,
    attempt: AttemptResult | None = "answered",
    attempt_reason: str | None = None,
) -> ClosingSnapshot:
    """Record the market's final opinion. One per commitment, ever.

    Like `add_resolution`, the `'capture'` attempt that produced the snapshot
    is written first, in the same transaction: ``'answered'`` for a captured
    close, ``'error'`` (with its reason) when the adapter declared the close
    unavailable on that look. ``attempt=None`` only for core's tombstone of an
    exhausted budget, which asks nothing and must stand on the attempts
    already on record (db/024).

    `clv` is passed in already computed rather than derived here or on read.
    A formula living in a query can be changed, and changing it silently
    rewrites every historical measurement — freezing the number at capture
    time is the same principle that freezes the commitment itself. Use
    `core.agent.closing_line_value()` to produce it.

    A `missed` snapshot is a tombstone, not a failure to write: it records that
    the close could not be captured and stops the capture sweep asking forever.
    Absent and unrecoverable are otherwise indistinguishable, and the close
    happens exactly once.

    The database enforces that a snapshot cannot predate `closes_at`, cannot
    exist for a commitment that declared no close, and cannot be written twice.
    All three surface as loud psycopg errors.

    `capture_lag_seconds` is filled in by the trigger and returned. It is not a
    parameter: how late a capture was is a measured fact, not something the
    caller gets to assert. A close captured thirty minutes late on a market
    that kept moving is a late price wearing the name "close", and the lag is
    what makes that detectable afterwards instead of invisible.
    """
    if status == "missed" and not reason:
        raise LedgerError(
            "a missed snapshot must say why — it is a record of permanent "
            "data loss, and an unexplained one is no better than an absent row."
        )

    with _pool().connection() as conn, conn.cursor() as cur:
        if attempt is not None:
            _insert_attempt(cur, commitment_id, attempt, attempt_reason, "capture")
        row = cur.execute(
            """
            INSERT INTO closing_snapshots
                (commitment_id, status, entry_price, close_price,
                 clv, clv_pct, reason, detail)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, commitment_id, captured_at, status, clv, clv_pct,
                      capture_lag_seconds
            """,
            (
                commitment_id,
                status,
                _num(entry_price),
                _num(close_price),
                _num(clv),
                _num(clv_pct),
                reason,
                Jsonb(detail or {}),
            ),
        ).fetchone()

    assert row is not None
    return ClosingSnapshot(
        id=row[0], commitment_id=row[1], captured_at=row[2],
        status=row[3], clv=row[4], clv_pct=row[5],
        capture_lag_seconds=row[6],
    )


def record_selection(
    commitment_id: int,
    selected: bool,
    note: str | None = None,
) -> int:
    """Record the operator's pick on a commitment.

    Deliberately not a column on `commitments`. The slate is committed at T and
    picked at T+30min, so a column would need an UPDATE against an immutable
    table — but the stronger reason is that the pick is itself a commitment. A
    database trigger rejects a selection made after the close, because a pick
    recorded once the line has moved is hindsight, not judgement, and would
    silently inflate any measurement of whether the operator beats the model.

    `selected=False` is a real answer and worth storing: declining is a
    decision, and it must not collapse into the same absent row as never
    having looked.
    """
    with _pool().connection() as conn:
        row = conn.execute(
            """
            INSERT INTO selections (commitment_id, selected, note)
            VALUES (%s, %s, %s)
            RETURNING id
            """,
            (commitment_id, selected, note),
        ).fetchone()
    assert row is not None
    return row[0]


# ---------------------------------------------------------------------------
# Model versions — append-only fits (db/010). Written by a weekly fit job, read
# by `form_thesis()`. Never edited: a bad fit is superseded, not repaired.
# ---------------------------------------------------------------------------

@dataclass(frozen=True, slots=True)
class ModelVersion:
    """One fitted model, exactly as the fit job recorded it."""

    id: int
    agent_id: int
    model: str
    fitted_at: datetime
    data_through: datetime
    params: dict[str, Any]
    diagnostics: dict[str, Any]


def record_model_version(
    *,
    agent_id: int,
    model: str,
    data_through: datetime,
    params: dict[str, Any],
    diagnostics: dict[str, Any] | None = None,
    usable: bool = True,
    reason: str | None = None,
) -> int:
    """Append one fit. `fitted_at` is the database's; `data_through` is the fence.

    `data_through` is the latest kickoff whose data the fit saw. The database
    refuses a fit whose fence is later than the moment it was recorded, and a
    fit marked unusable without a reason (db/010).
    """
    if data_through.tzinfo is None:
        raise LedgerError("data_through must be timezone-aware.")
    with _pool().connection() as conn:
        row = conn.execute(
            """
            INSERT INTO model_versions
                (agent_id, model, data_through, params, diagnostics, usable, reason)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (agent_id, model, data_through, Jsonb(params),
             Jsonb(diagnostics or {}), usable, reason),
        ).fetchone()
    assert row is not None
    return row[0]


def latest_model_version(
    agent_id: int, model: str, before: datetime
) -> ModelVersion | None:
    """The newest usable fit whose data ends strictly before `before`.

    `before` is the commit instant. Filtering on `data_through < before` is the
    walk-forward fence at read time: a thesis formed at t can never load a fit
    that saw t or anything after it (preregistration_nfl.md §4.2). Returns None
    when no such fit exists; the caller stands down rather than guessing.
    """
    if before.tzinfo is None:
        raise LedgerError("before must be timezone-aware.")
    with _pool().connection() as conn:
        row = conn.execute(
            """
            SELECT id, agent_id, model, fitted_at, data_through, params, diagnostics
              FROM model_versions
             WHERE agent_id = %s AND model = %s AND usable
               AND data_through < %s
             ORDER BY data_through DESC, id DESC
             LIMIT 1
            """,
            (agent_id, model, before),
        ).fetchone()
    if row is None:
        return None
    return ModelVersion(
        id=row[0], agent_id=row[1], model=row[2], fitted_at=row[3],
        data_through=row[4], params=row[5], diagnostics=row[6],
    )


# ---------------------------------------------------------------------------
# Pre-registration stamps (db/017). Append-only; the database sets the time.
# ---------------------------------------------------------------------------

def register_preregistration(*, document: str, section: str, content_sha256: str,
                             note: str | None = None) -> None:
    with _pool().connection() as conn:
        conn.execute(
            """
            INSERT INTO preregistrations (document, section, content_sha256, note)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (document, section, content_sha256) DO NOTHING
            """,
            (document, section, content_sha256, note),
        )


def preregistration_stamp(*, document: str, section: str, content_sha256: str,
                          conn: psycopg.Connection | None = None) -> tuple[datetime, datetime] | None:
    """(registered_at, the database's now()) for this exact text, or None.
    `conn` lets a read-only caller (the parlay dry run, as valemont_readonly) ask."""
    with _brief_conn(conn) as conn:
        row = conn.execute(
            """
            SELECT registered_at, now() FROM preregistrations
             WHERE document = %s AND section = %s AND content_sha256 = %s
            """,
            (document, section, content_sha256),
        ).fetchone()
    return None if row is None else (row[0], row[1])


# ---------------------------------------------------------------------------
# Web Push (db/019). App tables, not the ledger: mutable by design, owned by
# an auth.users id. The worker reaches them through DATABASE_URL like every
# other table (it bypasses RLS); apps/web reaches them as the signed-in owner.
# workers/core/push.py is the only caller.
# ---------------------------------------------------------------------------

NotificationStatus = Literal["sent", "partial", "failed"]


@dataclass(frozen=True)
class PushSubscription:
    """One device. `endpoint`, `p256dh` and `auth` are capabilities: never log
    them in full (push.py truncates the endpoint)."""

    id: int
    owner_id: str
    endpoint: str
    p256dh: str
    auth: str
    device_label: str | None


def active_push_subscriptions(owner_id: str | None = None) -> list[PushSubscription]:
    with _pool().connection() as conn:
        rows = conn.execute(
            """
            SELECT id, owner_id::text, endpoint, p256dh, auth, device_label
              FROM push_subscriptions
             WHERE active AND (%(owner)s::uuid IS NULL OR owner_id = %(owner)s::uuid)
             ORDER BY owner_id, id
            """,
            {"owner": owner_id},
        ).fetchall()
    return [PushSubscription(*r) for r in rows]


def record_notification(*, owner_id: str, kind: str, title: str, body: str | None,
                        deep_link: str | None) -> int:
    """Log a notification as `queued`, before any device is tried."""
    with _pool().connection() as conn:
        row = conn.execute(
            """
            INSERT INTO notifications (owner_id, kind, title, body, deep_link)
            VALUES (%s, %s, %s, %s, %s) RETURNING id
            """,
            (owner_id, kind, title, body, deep_link),
        ).fetchone()
    return int(row[0])


def finish_notification(notification_id: int, *, status: NotificationStatus,
                        error: str | None) -> None:
    with _pool().connection() as conn:
        conn.execute(
            "UPDATE notifications SET status = %s, error = %s, sent_at = now() WHERE id = %s",
            (status, error, notification_id),
        )


def mark_push_delivered(subscription_id: int) -> None:
    with _pool().connection() as conn:
        conn.execute(
            "UPDATE push_subscriptions SET last_success_at = now() WHERE id = %s",
            (subscription_id,),
        )


def mark_push_failed(subscription_id: int, *, deactivate: bool) -> None:
    """Record a failed delivery. `deactivate` for 404/410: the push service
    says the subscription is gone and will never work again."""
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE push_subscriptions
               SET failed_at = now(), active = active AND NOT %s
             WHERE id = %s
            """,
            (deactivate, subscription_id),
        )


def notification_sent_since(kind: str, hours: int) -> bool:
    """Has a `kind` notification left `queued` in the last `hours`? Used to
    send a threshold alert (db size, AI budget) once, not every run."""
    with _pool().connection() as conn:
        row = conn.execute(
            """
            SELECT EXISTS (
                SELECT 1 FROM notifications
                 WHERE kind = %s AND status <> 'queued'
                   AND created_at > now() - make_interval(hours => %s))
            """,
            (kind, hours),
        ).fetchone()
    return bool(row[0])


#: The owner's month, not UTC's: budgets and "once a month" alerts reset at
#: local midnight on the 1st (app_settings.timezone, America/Chicago default).
_LOCAL_MONTH_START = """
    (date_trunc('month', now() AT TIME ZONE coalesce(
        (SELECT timezone FROM app_settings), 'America/Chicago'))
     AT TIME ZONE coalesce((SELECT timezone FROM app_settings), 'America/Chicago'))
"""


def notification_sent_this_month(kind: str) -> bool:
    """Has a `kind` notification left `queued` since the 1st, owner's time?"""
    with _pool().connection() as conn:
        row = conn.execute(
            f"""
            SELECT EXISTS (
                SELECT 1 FROM notifications
                 WHERE kind = %s AND status <> 'queued'
                   AND created_at >= {_LOCAL_MONTH_START})
            """,
            (kind,),
        ).fetchone()
    return bool(row[0])


#: The latest delivered credit push (core/ai.py). tests_live runs this text.
AI_CREDIT_OUTAGE_SQL: Final = """
    SELECT kind FROM notifications
     WHERE kind IN ('ai_credit_empty', 'ai_credit_restored') AND status IN ('sent', 'partial')
     ORDER BY created_at DESC, id DESC
     LIMIT 1
"""


def ai_credit_outage_open(*, conn: psycopg.Connection | None = None) -> bool:
    """Is an Anthropic credit outage open (core/ai.py)? True when the latest
    delivered ai_credit_empty / ai_credit_restored push is the empty one."""
    with _brief_conn(conn) as c:
        row = c.execute(AI_CREDIT_OUTAGE_SQL).fetchone()
    return row is not None and row[0] == "ai_credit_empty"


# ---------------------------------------------------------------------------
# AI usage (db/020): append-only. core/ai.py is the only writer here; the web
# twin (Chat 2) writes as the owner through RLS.
# ---------------------------------------------------------------------------

def record_ai_usage(*, purpose: str, model: str, tokens_in: int, tokens_out: int,
                    cache_read_tokens: int, cache_write_tokens: int, batch: bool,
                    cost_usd: Decimal, critical: bool) -> int:
    """Append one row; returns its id."""
    with _pool().connection() as conn:
        row = conn.execute(
            """
            INSERT INTO ai_usage (purpose, model, tokens_in, tokens_out, cache_read_tokens,
                                  cache_write_tokens, batch, cost_usd, critical)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (purpose, model, tokens_in, tokens_out, cache_read_tokens, cache_write_tokens,
             batch, cost_usd, critical),
        ).fetchone()
    return int(row[0])


def ai_spend_month_to_date() -> Decimal:
    """Sum of ai_usage.cost_usd since the 1st of the owner's month."""
    with _pool().connection() as conn:
        row = conn.execute(
            f"SELECT coalesce(sum(cost_usd), 0) FROM ai_usage WHERE created_at >= {_LOCAL_MONTH_START}"
        ).fetchone()
    return Decimal(row[0])


# ---------------------------------------------------------------------------
# Job health (db/020): latest state only, one row per job, UPDATE in place.
# Written by core/jobs.py's wrapper; read by the health monitor. Every
# staleness judgement is made with the DATABASE clock, never the worker's
# (Kalshi adapter notes: no local now() for deadlines).
# ---------------------------------------------------------------------------

AlertState = Literal["ok", "alerted"]


@dataclass(frozen=True)
class JobHealth:
    job: str
    expected_interval_s: int
    last_ok_at: datetime | None
    last_error: str | None
    consecutive_failures: int
    alert_state: AlertState
    #: job_stale() on the database clock: the reference (see there) is older
    #: than twice the expected interval.
    stale: bool
    #: The same, counted from no earlier than the worker's boot (owner, Nov 9:
    #: the boot grace). It decides whether a NEW stale alert may go out;
    #: `stale` still decides recovery. None = no boot given: `stale` decides.
    stale_since_boot: bool | None = None


def job_stale(now: datetime, expected_interval_s: int, last_ok_at: datetime | None, updated_at: datetime | None,
              interval_changed_at: datetime | None, *, since: datetime | None = None) -> bool:
    """Stale: the reference moment is older than twice the expected interval.
    The reference is the last good run (or, if never ok, the last update),
    or the moment the interval last CHANGED when that is later (db/060;
    owner, 2026-11-02): a job moved from weekly to 6-hourly is not stale
    until 12 h after the change, not 12 h after its last weekly run (the false
    "arsenal_pool needs attention" of 2026-11-02 21:18 UTC). `since` (the
    worker's boot) is one more later reference: max(last_ok_at, boot_at)
    (owner, Nov 9; the false "sports_live needs attention" on every
    redeploy). Pure."""
    ref = last_ok_at or updated_at
    for later in (interval_changed_at, since):
        if later is not None and (ref is None or later > ref):
            ref = later
    return ref is not None and now - ref > timedelta(seconds=2 * expected_interval_s)


#: tests_live runs these texts. interval_changed_at moves ONLY when the
#: stored interval differs (a plain re-registration at boot leaves it).
JOB_REGISTER_SQL: Final = """
    INSERT INTO job_health (job, expected_interval_s) VALUES (%s, %s)
    ON CONFLICT (job) DO UPDATE SET
        expected_interval_s = EXCLUDED.expected_interval_s,
        interval_changed_at = CASE WHEN job_health.expected_interval_s <> EXCLUDED.expected_interval_s
                                   THEN now() ELSE job_health.interval_changed_at END,
        retired_at = NULL
"""

JOB_HEALTH_ROWS_SQL: Final = """
    SELECT job, expected_interval_s, last_ok_at, last_error, consecutive_failures,
           alert_state, now(), updated_at, interval_changed_at
      FROM job_health
     -- Retired jobs (db/023) are history, not health: kept, not watched.
     WHERE retired_at IS NULL
     ORDER BY job
"""


def job_register(job: str, expected_interval_s: int, *, conn: psycopg.Connection | None = None) -> None:
    """Create the job's row, or update its interval. Never resets its state.
    A retired job (db/023) that is scheduled again is un-retired: it is live.
    A changed interval stamps interval_changed_at (db/060)."""
    with _brief_conn(conn) as c:
        c.execute(JOB_REGISTER_SQL, (job, expected_interval_s))


def job_started(job: str) -> None:
    with _pool().connection() as conn:
        conn.execute(
            "UPDATE job_health SET last_started_at = now(), updated_at = now() WHERE job = %s",
            (job,),
        )


def job_succeeded(job: str, note: str | None = None) -> None:
    """A good run. `note` (already redacted) records a deliberate skip, e.g.
    'skipped: AI budget spent', in last_error without counting a failure."""
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE job_health
               SET last_ok_at = now(), consecutive_failures = 0, last_error = left(%s, 500),
                   updated_at = now()
             WHERE job = %s
            """,
            (note, job),
        )


def job_note(job: str) -> str | None:
    """A job's latest note (job_health.last_error: a success note or the
    error): the egress job reads its own to carry the day's total."""
    with _pool().connection() as conn:
        row = conn.execute("SELECT last_error FROM job_health WHERE job = %s", (job,)).fetchone()
    return row[0] if row else None


def egress_record_sample(day: date, *, total_bytes: int, carried_bytes: int, by_job: Mapping[str, int],
                         final: bool = False, conn: psycopg.Connection | None = None) -> int:
    """One egress_samples row (db/057, append-only): the egress job's day
    total so far, or with `final` the day just closed at the rollover."""
    with _brief_conn(conn) as c:
        return int(c.execute(
            "INSERT INTO egress_samples (day, total_bytes, carried_bytes, by_job, final) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING id",
            (day, total_bytes, min(carried_bytes, total_bytes), Jsonb(dict(by_job)), final)).fetchone()[0])


def job_failed(job: str, error: str) -> None:
    """`error` must already be redacted and short (core/jobs.py does both)."""
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE job_health
               SET consecutive_failures = consecutive_failures + 1,
                   last_error = left(%s, 500), updated_at = now()
             WHERE job = %s
            """,
            (error, job),
        )


def job_health_rows(*, conn: psycopg.Connection | None = None, boot_at: datetime | None = None,
                    start_delays: Mapping[str, int] | None = None) -> list[JobHealth]:
    """Every live job; `stale` by job_stale() on the DATABASE clock (now() is
    read in the same query, so worker clock skew never moves it). With
    `boot_at` (the worker's, ~30 ms off the database's), also
    `stale_since_boot`, counted from the job's first run: boot plus its
    `start_delays` seconds (0 when absent)."""
    delays = start_delays or {}
    with _brief_conn(conn) as c:
        rows = c.execute(JOB_HEALTH_ROWS_SQL).fetchall()
    return [JobHealth(r[0], r[1], r[2], r[3], r[4], r[5], job_stale(r[6], r[1], r[2], r[7], r[8]),
                      None if boot_at is None else job_stale(r[6], r[1], r[2], r[7], r[8],
                                                             since=boot_at + timedelta(seconds=delays.get(r[0], 0))))
            for r in rows]


def set_job_alert_state(job: str, state: AlertState) -> None:
    with _pool().connection() as conn:
        conn.execute(
            "UPDATE job_health SET alert_state = %s, updated_at = now() WHERE job = %s",
            (state, job),
        )


# ---------------------------------------------------------------------------
# Database size (the free tier's 500 MB cap)
# ---------------------------------------------------------------------------

def database_size(top: int = 10) -> tuple[int, list[tuple[str, int]]]:
    """(total bytes, [(table, total relation bytes)] for the `top` largest)."""
    with _pool().connection() as conn:
        total = conn.execute("SELECT pg_database_size(current_database())").fetchone()[0]
        tables = conn.execute(
            """
            SELECT c.relname, pg_total_relation_size(c.oid)
              FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r'
             ORDER BY 2 DESC LIMIT %s
            """,
            (top,),
        ).fetchall()
    return int(total), [(name, int(size)) for name, size in tables]


# ---------------------------------------------------------------------------
# Job queue (db/020): the app enqueues, the worker claims with
# FOR UPDATE SKIP LOCKED, so two pollers never take the same row.
# ---------------------------------------------------------------------------

#: A `running` row older than this belongs to a worker that died mid-job.
QUEUE_STUCK_AFTER = timedelta(minutes=10)
QUEUE_MAX_ATTEMPTS = 5


@dataclass(frozen=True)
class QueuedJob:
    id: int
    kind: str
    payload: dict[str, Any]
    attempts: int  # including this one


def queue_claim() -> QueuedJob | None:
    """Claim the next due job (or one abandoned mid-run), counting an attempt."""
    with _pool().connection() as conn:
        row = conn.execute(
            """
            UPDATE job_queue
               SET status = 'running', locked_at = now(), attempts = attempts + 1
             WHERE id = (
                 SELECT id FROM job_queue
                  WHERE attempts < %(max)s
                    AND ((status = 'queued' AND run_after <= now())
                      OR (status = 'running' AND locked_at < now() - %(stuck)s))
                  ORDER BY run_after, id
                  LIMIT 1
                  FOR UPDATE SKIP LOCKED)
            RETURNING id, kind, payload, attempts
            """,
            {"max": QUEUE_MAX_ATTEMPTS, "stuck": QUEUE_STUCK_AFTER},
        ).fetchone()
    return None if row is None else QueuedJob(*row)


def queue_done(job_id: int) -> None:
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE job_queue
               SET status = 'done', locked_at = NULL, finished_at = now(), last_error = NULL
             WHERE id = %s
            """,
            (job_id,),
        )


def queue_retry(job_id: int, error: str, delay: timedelta) -> None:
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE job_queue
               SET status = 'queued', locked_at = NULL, last_error = left(%s, 500),
                   run_after = now() + %s
             WHERE id = %s
            """,
            (error, delay, job_id),
        )


#: tests_live runs this text.
QUEUE_DEFER_SQL: Final = """
    UPDATE job_queue
       SET status = 'queued', locked_at = NULL, last_error = left(%s, 500),
           run_after = now() + %s, attempts = greatest(attempts - 1, 0)
     WHERE id = %s
"""


def queue_defer(job_id: int, error: str, delay: timedelta, *, conn: psycopg.Connection | None = None) -> None:
    """Retry after `delay` WITHOUT spending the attempt this claim counted:
    the failure was not the job's (the Anthropic account's credit is empty,
    core/ai.py), so an outage never exhausts a queued job."""
    with _brief_conn(conn) as c:
        c.execute(QUEUE_DEFER_SQL, (error, delay, job_id))


def queue_fail(job_id: int, error: str) -> None:
    with _pool().connection() as conn:
        conn.execute(
            """
            UPDATE job_queue
               SET status = 'failed', locked_at = NULL, finished_at = now(),
                   last_error = left(%s, 500)
             WHERE id = %s
            """,
            (error, job_id),
        )


def queue_fail_exhausted() -> int:
    """Fail `running` rows abandoned on their last allowed attempt; returns how many."""
    with _pool().connection() as conn:
        cur = conn.execute(
            """
            UPDATE job_queue
               SET status = 'failed', locked_at = NULL, finished_at = now(),
                   last_error = 'abandoned mid-run on the final attempt'
             WHERE status = 'running' AND attempts >= %s AND locked_at < now() - %s
            """,
            (QUEUE_MAX_ATTEMPTS, QUEUE_STUCK_AFTER),
        )
        return cur.rowcount


# ---------------------------------------------------------------------------
# Goals (db/021): an app table, edited in place, except its carry history.
# The carry rules live in SQL (carry_over_goals, goal_periods_to_roll), so the
# worker, apps/web's ensureRollover and scripts/goals_rollover.py share one
# copy. The worker's DATABASE_URL role bypasses RLS: owner_id is passed or
# read from app_settings, never taken from auth.uid().
# ---------------------------------------------------------------------------

#: The horizons that have periods, and so roll over. long_term never does.
RolloverHorizon = Literal["weekly", "monthly"]
GoalHorizon = Literal["weekly", "monthly", "long_term"]


@dataclass(frozen=True)
class WeekGoalCounts:
    """The owner's current week (Monday, owner's timezone). Goals moved on to
    a later week and dropped goals are in none of the three."""

    open: int
    done: int
    #: Open goals that arrived by carry-over.
    carried_in: int

    @property
    def held(self) -> int:
        """Goals holding one of the week's slots: open + done. Dropped and
        moved-on goals are already outside all three counts."""
        return self.open + self.done


def owner_id() -> str:
    """The one owner (app_settings, seeded by db/020)."""
    with _pool().connection() as conn:
        row = conn.execute("SELECT owner_id::text FROM app_settings").fetchone()
    if row is None:
        raise LedgerError("app_settings has no row; db/020 seeds it with the owner id")
    return row[0]


def carry_over_goals(horizon: RolloverHorizon, from_date: date) -> int:
    """Carry the open goals of one ENDED period into the next. Returns rows
    inserted; 0 when they were already carried. The database refuses a period
    that has not ended in the owner's timezone, or a misaligned date."""
    with _pool().connection() as conn:
        row = conn.execute("SELECT carry_over_goals(%s, %s)", (horizon, from_date)).fetchone()
    return int(row[0])


def goal_periods_to_roll(horizon: RolloverHorizon) -> list[date]:
    """Ended periods still holding an open, uncarried goal, oldest first."""
    with _pool().connection() as conn:
        rows = conn.execute("SELECT goal_periods_to_roll(%s)", (horizon,)).fetchall()
    return [r[0] for r in rows]


def add_goal(*, title: str, horizon: GoalHorizon, period_start: date | None,
             area: str | None = None, notes: str | None = None,
             owner: str | None = None) -> str:
    """Insert one goal for `owner` (default: the app_settings owner). Returns its id."""
    owner = owner or owner_id()
    with _pool().connection() as conn:
        row = conn.execute(
            """
            INSERT INTO goals (owner_id, title, horizon, period_start, area, notes)
            VALUES (%s, %s, %s, %s, %s, %s) RETURNING id::text
            """,
            (owner, title, horizon, period_start, area, notes),
        ).fetchone()
    return row[0]


#: The slot rule, in SQL: a goal holds one of the week's ten slots when it is
#: open or done in this period. Dropped goals and goals moved on to a later
#: week (a carried row points at them) hold none. apps/web's holdsSlot()
#: (src/lib/goals/types.ts) is the same rule for the count, the strip and the
#: 11th-goal warning. tests_live/test_goals_sql.py runs this exact text.
WEEK_GOAL_COUNTS_SQL: Final = """
    SELECT count(*) FILTER (WHERE g.status = 'open'),
           count(*) FILTER (WHERE g.status = 'done'),
           count(*) FILTER (WHERE g.status = 'open' AND g.carried_from IS NOT NULL)
      FROM goals g
     WHERE g.owner_id = (SELECT owner_id FROM app_settings)
       AND g.horizon = 'weekly'
       AND g.period_start = date_trunc('week', goal_local_today())::date
       AND NOT EXISTS (SELECT 1 FROM goals c WHERE c.carried_from = g.id)
"""


def this_week_goal_counts() -> WeekGoalCounts:
    """Open, done and carried-in weekly goals for the owner's current week."""
    with _pool().connection() as conn:
        row = conn.execute(WEEK_GOAL_COUNTS_SQL).fetchone()
    return WeekGoalCounts(*(int(v) for v in row))


# ---------------------------------------------------------------------------
# Capital (db/026): money tables, append-only, every row carries mode. Values
# come from one SQL function, capital_value_as_of(mode, at), so the worker's
# snapshots and the web's v_capital_today read the same numbers. Paper and
# live are separate rows everywhere here; nothing sums across modes.
# ---------------------------------------------------------------------------

CapitalMode = Literal["paper", "live"]
CAPITAL_MODES: Final[tuple[CapitalMode, ...]] = ("paper", "live")


def capital_local_today() -> date:
    """Today in the owner's timezone, by the database's clock (db/021)."""
    with _pool().connection() as conn:
        row = conn.execute("SELECT goal_local_today()").fetchone()
    return row[0]


def capital_first_day(mode: CapitalMode) -> date | None:
    """The local date of the earliest data any source has for `mode`; None
    when the mode has none (no snapshots are written for it)."""
    with _pool().connection() as conn:
        row = conn.execute(
            """
            SELECT (capital_first_at(%s) AT TIME ZONE coalesce(
                       (SELECT timezone FROM app_settings LIMIT 1), 'America/Chicago'))::date
            """,
            (mode,),
        ).fetchone()
    return row[0]


#: Every day in [first, last] gets each source's closing value as of the end
#: of that local day. Days already written are skipped before the insert (so
#: a nightly pass over the whole history burns no ids), and ON CONFLICT covers
#: a race with another writer. db/026's trigger refuses any day not yet ended.
#: tests_live/test_capital_sql.py runs this exact text.
CAPITAL_SNAPSHOT_SQL: Final = """
    INSERT INTO capital_snapshots (owner_id, snap_date, mode, source, value)
    SELECT s.owner_id, d.day, %(mode)s, v.source, v.value
      FROM app_settings s
     CROSS JOIN LATERAL (
           SELECT g::date AS day
             FROM generate_series(%(first)s::date, %(last)s::date, interval '1 day') g
          ) d
     CROSS JOIN LATERAL capital_value_as_of(%(mode)s, capital_day_end(d.day)) v
     WHERE NOT EXISTS (
           SELECT 1 FROM capital_snapshots x
            WHERE x.owner_id = s.owner_id AND x.snap_date = d.day
              AND x.mode = %(mode)s AND x.source = v.source)
    ON CONFLICT (owner_id, snap_date, mode, source) DO NOTHING
"""


def write_capital_snapshots(mode: CapitalMode, first: date, last: date) -> int:
    """Write the closing value of every source for each day first..last
    (inclusive) not yet snapshotted. Returns rows inserted."""
    if mode not in CAPITAL_MODES:
        raise LedgerError(f"unknown capital mode {mode!r}")
    if last < first:
        raise LedgerError(f"capital snapshot range is empty: {first} > {last}")
    with _pool().connection() as conn:
        cur = conn.execute(CAPITAL_SNAPSHOT_SQL, {"mode": mode, "first": first, "last": last})
        return cur.rowcount


# ---------------------------------------------------------------------------
# Morning brief (db/029, db/030). The sections come from the context-provider
# registry (brief_section = true, in sort order); the content from
# context_snapshot(), the same SQL Wags reads. briefs and brief_deliveries are
# append-only: a regenerated brief is a new row, the latest per date wins
# (v_briefs_latest), and a date is delivered at most once.
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class BriefSection:
    key: str
    title: str
    sort: int


@contextmanager
def _brief_conn(conn: psycopg.Connection | None) -> Iterator[psycopg.Connection]:
    """The given connection (a tests_live transaction that is rolled back),
    else one from the pool. Production never passes one."""
    if conn is not None:
        yield conn
    else:
        with _pool().connection() as pooled:
            yield pooled


#: tests_live/test_brief_sql.py runs this exact text.
BRIEF_SECTIONS_SQL: Final = """
    SELECT key, label, sort FROM context_providers
     WHERE enabled AND brief_section
     ORDER BY sort, key
"""

#: THE selector of "today's brief" for the worker (the push job, the script):
#: v_briefs_latest, which never contains a test brief (is_test). The web's
#: real views read the same view; ctx_brief() does too.
LATEST_BRIEF_SQL: Final = """
    SELECT id, brief_date, body, fallback, model, word_count, created_at
      FROM v_briefs_latest WHERE kind = %s AND brief_date = %s
"""


def brief_sections(*, conn: psycopg.Connection | None = None) -> list[BriefSection]:
    with _brief_conn(conn) as c:
        rows = c.execute(BRIEF_SECTIONS_SQL).fetchall()
    return [BriefSection(*r) for r in rows]


def context_snapshot(*, conn: psycopg.Connection | None = None) -> dict[str, Any]:
    """Every enabled provider's slice plus the clock (db/029). Not recorded:
    context_snapshots is Wags's record of what it knew."""
    with _brief_conn(conn) as c:
        return c.execute("SELECT context_snapshot()").fetchone()[0]


def owner_local_now(*, conn: psycopg.Connection | None = None) -> datetime:
    """The owner's wall-clock time, by the DATABASE's clock (never the
    worker's: Kalshi adapter notes). Naive, in America/Chicago (app_settings)."""
    with _brief_conn(conn) as c:
        return c.execute(
            "SELECT now() AT TIME ZONE coalesce((SELECT timezone FROM app_settings LIMIT 1), 'America/Chicago')"
        ).fetchone()[0]


@dataclass(frozen=True)
class BriefRow:
    id: int
    brief_date: date
    body: dict[str, Any]
    fallback: bool
    model: str | None
    word_count: int
    created_at: datetime


def latest_brief(kind: str, day: date, *, conn: psycopg.Connection | None = None) -> BriefRow | None:
    """The newest REAL brief of `kind` for `day`. A test brief never counts,
    however new (LATEST_BRIEF_SQL reads v_briefs_latest)."""
    with _brief_conn(conn) as c:
        row = c.execute(LATEST_BRIEF_SQL, (kind, day)).fetchone()
    return BriefRow(*row) if row else None


def insert_brief(*, kind: str, day: date, body: Mapping[str, Any], model: str | None,
                 ai_usage_id: int | None, fallback: bool, voice_version: str,
                 word_count: int, conn: psycopg.Connection | None = None) -> int:
    """A new brief row (never an edit). period_* is the owner's local day."""
    with _brief_conn(conn) as c:
        return c.execute(
            """
            INSERT INTO briefs (period_start, period_end, body, kind, brief_date, model,
                                ai_usage_id, fallback, voice_version, word_count)
            SELECT (%(day)s::timestamp AT TIME ZONE tz), ((%(day)s::date + 1)::timestamp AT TIME ZONE tz),
                   %(body)s, %(kind)s, %(day)s, %(model)s, %(usage)s, %(fallback)s, %(voice)s, %(words)s
              FROM (SELECT coalesce((SELECT timezone FROM app_settings LIMIT 1), 'America/Chicago') AS tz) z
            RETURNING id
            """,
            {"day": day, "body": Jsonb(dict(body)), "kind": kind, "model": model, "usage": ai_usage_id,
             "fallback": fallback, "voice": voice_version, "words": word_count},
        ).fetchone()[0]


@contextmanager
def brief_generation_lock(kind: str, day: date, *, conn: psycopg.Connection | None = None) -> Iterator[None]:
    """Hold a database lock while one process makes `day`'s brief.

    The generate job and the push job both make a brief when none exists, and
    at boot they start together: on 2026-10-10 17:48 both called Claude and
    wrote two briefs a second apart. Whoever holds this lock re-checks
    latest_brief() before generating (core/brief.ensure_brief), so the second
    one finds the first one's row. A session lock on its own pooled
    connection (the brief is written on others); in tests_live, the given
    connection's transaction-scoped lock.
    """
    key = f"brief_generate:{kind}:{day}"
    if conn is not None:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (key,))
        yield
        return
    with _pool().connection() as held:
        held.execute("SELECT pg_advisory_lock(hashtext(%s))", (key,))
        try:
            yield
        finally:
            held.execute("SELECT pg_advisory_unlock(hashtext(%s))", (key,))


def brief_cost(brief_id: int) -> Decimal | None:
    """The cost of the AI call a brief was accepted from (None for a fallback)."""
    with _pool().connection() as conn:
        row = conn.execute(
            "SELECT u.cost_usd FROM briefs b JOIN ai_usage u ON u.id = b.ai_usage_id WHERE b.id = %s",
            (brief_id,),
        ).fetchone()
    return row[0] if row else None


def brief_delivered(kind: str, day: date, *, conn: psycopg.Connection | None = None) -> bool:
    with _brief_conn(conn) as c:
        return bool(c.execute(
            "SELECT EXISTS (SELECT 1 FROM brief_deliveries WHERE kind = %s AND brief_date = %s)",
            (kind, day),
        ).fetchone()[0])


def deliver_brief_once(*, kind: str, day: date, brief_id: int, late: bool,
                       send: Callable[[], int | None],
                       conn: psycopg.Connection | None = None) -> int | None:
    """Push a brief at most once per kind and date.

    In one transaction: take a lock on (kind, date), return None if a
    delivery is already recorded, else call `send()` (which pushes and returns
    the notification id) and record the delivery. A send that raises rolls
    the claim back, so a failed push can be retried; two workers, or a cron
    fire and a boot catch-up, can never both push. The database refuses a
    delivery of a test brief (db/030 brief_deliveries_match).
    """
    with _brief_conn(conn) as c, c.transaction():
        c.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"brief_delivery:{kind}:{day}",))
        if c.execute(
            "SELECT EXISTS (SELECT 1 FROM brief_deliveries WHERE kind = %s AND brief_date = %s)",
            (kind, day),
        ).fetchone()[0]:
            return None
        notification_id = send()
        return c.execute(
            """
            INSERT INTO brief_deliveries (brief_id, kind, brief_date, notification_id, late)
            VALUES (%s, %s, %s, %s, %s) RETURNING id
            """,
            (brief_id, kind, day, notification_id, late),
        ).fetchone()[0]


# ---------------------------------------------------------------------------
# Feed (db/032, db/033): sources, items, stories, rules, the calibration log.
# App tables the worker edits in place, except content_items, which is frozen
# after insert but for clearing its embedding. Real and test rows never mix:
# every story/candidate query takes `is_test`, and the database refuses an
# item whose is_test differs from its source's or story's.
# Embeddings travel as pgvector text ('[0.1,0.2,...]') cast to halfvec.
# ---------------------------------------------------------------------------

FeedFetchStatus = Literal["ok", "not_modified"]


def _vec_text(vector: Sequence[float]) -> str:
    return "[" + ",".join(f"{float(x):.6g}" for x in vector) + "]"


class _HalfvecBinaryLoader(Loader):
    """pgvector's halfvec in binary (halfvec_send: int16 dim, int16 unused,
    then dim IEEE half floats, network order) straight to float32. ~770 bytes
    on the wire for 384 dimensions against ~4.7 KB as text (egress fix 2,
    2026-10-15)."""
    format = Format.BINARY

    def load(self, data: Any) -> "array[float]":
        b = bytes(data)
        dim = struct.unpack_from(">H", b, 0)[0]
        return array("f", struct.unpack_from(f">{dim}e", b, 4))


_HALFVEC_OID: int | None = None
_VECTOR_READY: "weakref.WeakSet[psycopg.Connection]" = weakref.WeakSet()


def _binary_vectors(c: psycopg.Connection, cur: psycopg.Cursor | None = None) -> None:
    """Let `c` (and `cur`, a cursor already open on it) read halfvec columns
    in binary (execute(..., binary=True)): registered once per connection;
    the type's oid looked up once per process. A cursor copies the
    connection's adapters when it is created, so one opened before this call
    must be given too. Every vector read in this module goes through it."""
    global _HALFVEC_OID
    if c in _VECTOR_READY:
        if cur is not None:
            cur.adapters.register_loader(_HALFVEC_OID, _HalfvecBinaryLoader)  # type: ignore[arg-type]
        return
    if _HALFVEC_OID is None:
        # From the catalog, not ::regtype: a role without USAGE on the
        # extensions schema (valemont_readonly) can still look it up.
        _HALFVEC_OID = int(c.execute(
            "SELECT t.oid FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace "
            "WHERE n.nspname = 'extensions' AND t.typname = 'halfvec'").fetchone()[0])
    c.adapters.register_loader(_HALFVEC_OID, _HalfvecBinaryLoader)
    if cur is not None:
        cur.adapters.register_loader(_HALFVEC_OID, _HalfvecBinaryLoader)
    _VECTOR_READY.add(c)


def _vec_parse(text: Any) -> tuple[float, ...] | None:
    if text is None:
        return None
    if isinstance(text, (list, tuple, array)):
        return tuple(float(x) for x in text)
    return tuple(float(x) for x in str(text).strip("[]").split(",") if x)


def _vec_array(text: Any) -> "array[float] | None":
    """A vector as float32 (array 'f'): 4 bytes a dimension, against about 32
    for a tuple of Python floats. The embeddings are halfvec (16-bit) in the
    database, so float32 loses nothing (Chat 3 Phase 1 hotfix: 2,766
    candidate vectors took 32.5 MB as tuples, about 4 MB as arrays)."""
    if text is None:
        return None
    if isinstance(text, (list, tuple, array)):
        return array("f", text)
    return array("f", [float(x) for x in str(text).strip("[]").split(",") if x])


@dataclass(frozen=True)
class FeedSource:
    id: int
    slug: str
    name: str
    pillars: tuple[str, ...]
    sport: str | None
    kind: str
    url: str
    priority: int
    include_categories: tuple[str, ...] | None
    etag: str | None
    last_modified: str | None
    #: None until the first successful fetch: that is "first fetch".
    last_ok_at: datetime | None
    consecutive_failures: int
    alerted: bool
    is_test: bool
    #: A Google News query's `when:` window (db/032 default 2); the ingest
    #: drops items older than this plus 2 days.
    gnews_window_days: int = 2
    #: First-party (db/045): the "Official" tag; summarized first.
    official: bool = False
    #: A page or hn source's config (feed/watch.py), else None.
    config: dict[str, Any] | None = None


_FEED_SOURCE_COLS = """
    id, slug, name, pillars, sport, kind, url, priority, include_categories, etag, last_modified,
    last_ok_at, consecutive_failures, alerted_at IS NOT NULL, is_test, gnews_window_days, official, config
"""


def _feed_source(row: Sequence[Any]) -> FeedSource:
    r = list(row)
    r[3] = tuple(r[3])
    r[8] = tuple(r[8]) if r[8] else None
    return FeedSource(*r)


def feed_sync_sources(specs: Sequence[Any], *, conn: psycopg.Connection | None = None) -> tuple[int, int]:
    """Upsert every spec by slug (feed/sources.py SourceSpec); set active =
    false on every real source whose slug is no longer listed. Never deletes.
    A changed URL resets the conditional-GET state. Returns (upserted,
    deactivated)."""
    with _brief_conn(conn) as c, c.transaction():
        for s in specs:
            c.execute(
                """
                INSERT INTO sources (slug, name, pillars, sport, kind, url, priority, active,
                                     include_categories, gnews_window_days, notes, official, config)
                VALUES (%(slug)s, %(name)s, %(pillars)s, %(sport)s, %(kind)s, %(url)s, %(priority)s,
                        %(active)s, %(cats)s, %(window)s, %(notes)s, %(official)s, %(config)s)
                ON CONFLICT (slug) DO UPDATE SET
                    name = EXCLUDED.name, pillars = EXCLUDED.pillars, sport = EXCLUDED.sport,
                    kind = EXCLUDED.kind, priority = EXCLUDED.priority, active = EXCLUDED.active,
                    include_categories = EXCLUDED.include_categories,
                    gnews_window_days = EXCLUDED.gnews_window_days, notes = EXCLUDED.notes,
                    official = EXCLUDED.official, config = EXCLUDED.config,
                    etag = CASE WHEN sources.url = EXCLUDED.url THEN sources.etag END,
                    last_modified = CASE WHEN sources.url = EXCLUDED.url THEN sources.last_modified END,
                    url = EXCLUDED.url
                 WHERE NOT sources.is_test
                """,
                {"slug": s.slug, "name": s.name, "pillars": list(s.pillars), "sport": s.sport,
                 "kind": s.kind, "url": s.url, "priority": s.priority, "active": s.active,
                 "cats": list(s.include_categories) if s.include_categories else None,
                 "window": s.window_days, "notes": s.notes,
                 "official": bool(getattr(s, "official", False)),
                 "config": Jsonb(s.config) if getattr(s, "config", None) is not None else None},
            )
        gone = c.execute(
            "UPDATE sources SET active = false WHERE active AND NOT is_test AND NOT (slug = ANY(%s))",
            ([s.slug for s in specs],),
        ).rowcount
    return len(specs), gone


def feed_active_sources(*, conn: psycopg.Connection | None = None) -> list[FeedSource]:
    """Active real sources the 30-minute ingest fetches, lowest priority
    number first. Not the `github` source: the daily repos job owns it
    (db/049, feed/repos.py); nor the `tmdb` one: the recommendations job
    owns it (db/053, screening/rec_jobs.py)."""
    with _brief_conn(conn) as c:
        rows = c.execute(f"SELECT {_FEED_SOURCE_COLS} FROM sources WHERE active AND NOT is_test "
                         "AND kind NOT IN ('github', 'tmdb') ORDER BY priority, slug").fetchall()
    return [_feed_source(r) for r in rows]


def feed_source(slug: str, *, conn: psycopg.Connection | None = None) -> FeedSource:
    with _brief_conn(conn) as c:
        row = c.execute(f"SELECT {_FEED_SOURCE_COLS} FROM sources WHERE slug = %s", (slug,)).fetchone()
    if row is None:
        raise LedgerError(f"no source with slug {slug!r}")
    return _feed_source(row)


def feed_rules(*, conn: psycopg.Connection | None = None) -> list[tuple[int, str, str | None, str]]:
    """Active rules as (id, kind, pillar, pattern)."""
    with _brief_conn(conn) as c:
        return [tuple(r) for r in c.execute(
            "SELECT id, kind, pillar, pattern FROM feed_rules WHERE active ORDER BY id").fetchall()]


def feed_source_ok(source_id: int, *, status: FeedFetchStatus, etag: str | None,
                   last_modified: str | None, conn: psycopg.Connection | None = None) -> None:
    """A good fetch: failures reset, the one-shot alert re-armed."""
    with _brief_conn(conn) as c:
        c.execute(
            """
            UPDATE sources
               SET last_fetched_at = now(), last_ok_at = now(), last_status = %s, last_error = NULL,
                   consecutive_failures = 0, alerted_at = NULL,
                   etag = left(%s, 500), last_modified = left(%s, 100)
             WHERE id = %s
            """,
            (status, etag, last_modified, source_id),
        )


def feed_source_failed(source_id: int, error: str, *,
                       conn: psycopg.Connection | None = None) -> tuple[int, bool]:
    """Count a failed fetch. `error` must already be redacted (core/jobs.describe).
    Returns (consecutive failures, already alerted for this outage)."""
    with _brief_conn(conn) as c:
        row = c.execute(
            """
            UPDATE sources
               SET last_fetched_at = now(), last_status = 'error', last_error = left(%s, 500),
                   consecutive_failures = consecutive_failures + 1
             WHERE id = %s
         RETURNING consecutive_failures, alerted_at IS NOT NULL
            """,
            (error, source_id),
        ).fetchone()
    return int(row[0]), bool(row[1])


def feed_source_alerted(source_id: int, *, conn: psycopg.Connection | None = None) -> None:
    with _brief_conn(conn) as c:
        c.execute("UPDATE sources SET alerted_at = now() WHERE id = %s", (source_id,))


def feed_known(source_id: int, external_ids: Sequence[str], urls: Sequence[str], *,
               conn: psycopg.Connection | None = None) -> tuple[set[str], set[str]]:
    """Exact dedupe, level 1: which of these external ids this source already
    has, and which of these canonical URLs exist anywhere."""
    with _brief_conn(conn) as c:
        ext = {r[0] for r in c.execute(
            "SELECT external_id FROM content_items WHERE source_id = %s AND external_id = ANY(%s)",
            (source_id, list(external_ids))).fetchall()}
        known_urls = {r[0] for r in c.execute(
            "SELECT url FROM content_items WHERE url = ANY(%s)", (list(urls),)).fetchall()} if urls else set()
    return ext, known_urls


@dataclass(frozen=True)
class FeedItemIn:
    external_id: str
    url: str | None
    google_url: str | None
    title: str
    teaser: str | None
    published_at: datetime
    decode_failed: bool
    #: 'date' when the source states only a day (db/045).
    precision: str = "time"
    #: Kept by a tech source's first fetch whatever its age (db/045): first
    #: seen at deploy, so never counted in the latency report.
    backfill: bool = False


def feed_insert_seeded(source: FeedSource, items: Sequence[FeedItemIn], *,
                       conn: psycopg.Connection | None = None) -> int:
    """Record items as seen without ingesting them (an undated source's first
    fetch). No story, no embedding; never shown. Returns rows written."""
    written = 0
    with _brief_conn(conn) as c, c.transaction():
        for it in items:
            written += c.execute(
                """
                INSERT INTO content_items (source_id, external_id, url, google_url, title, teaser,
                                           published_at, fetched_at, seeded, decode_failed, is_test,
                                           published_precision, backfill)
                -- LEAST: the worker's clock can run ahead of the database's
                -- now(), and db/032 refuses published_at > fetched_at.
                VALUES (%s, %s, %s, %s, %s, %s, LEAST(%s, now()), now(), true, %s, %s, %s, %s)
                ON CONFLICT DO NOTHING
                """,
                (source.id, it.external_id, it.url, it.google_url, it.title, it.teaser,
                 it.published_at, it.decode_failed, source.is_test, it.precision, it.backfill),
            ).rowcount
    return written


#: The story candidates an item is compared with, one row per MEMBER: stories
#: of the same world (real or test) FIRST seen within `hours` (feed/cluster.py:
#: a story stops absorbing items 48 h after it began, however recently its
#: last item came), each member's title and title-only embedding, and whether
#: the story is a tech story (db/045: a tech item joins only tech stories, any
#: other item never one, so a join can never put a story in two worlds).
#: tests_live/test_feed_ledger.py runs this exact text.
FEED_CANDIDATES_SQL: Final = """
    SELECT st.id, st.item_count, i.title, i.title_embedding,
           CASE WHEN 'tech' = ANY (st.pillars) THEN 'tech'
                WHEN 'screening' = ANY (st.pillars) THEN 'screening' ELSE 'main' END,
           i.id
      FROM stories st
      JOIN content_items i ON i.story_id = st.id
     WHERE st.is_test = %(is_test)s
       AND st.first_seen_at > now() - make_interval(hours => %(hours)s)
       AND i.title_embedding IS NOT NULL
       AND (%(since)s::timestamptz IS NULL OR i.fetched_at > %(since)s::timestamptz)
       AND i.id <> ALL (%(skip)s::bigint[])
     ORDER BY st.id, i.id
"""

#: The candidate window without a vector (feed/candidates.py, every ingest
#: run; egress fix 1, 2026-10-15): each story of the window's id, item count
#: and world. A few dozen bytes a story, against
#: ~4.8 KB a member for FEED_CANDIDATES_SQL.
FEED_CANDIDATE_WINDOW_SQL: Final = """
    SELECT st.id, st.item_count,
           CASE WHEN 'tech' = ANY (st.pillars) THEN 'tech'
                WHEN 'screening' = ANY (st.pillars) THEN 'screening' ELSE 'main' END
      FROM stories st
     WHERE st.is_test = %(is_test)s
       AND st.first_seen_at > now() - make_interval(hours => %(hours)s)
"""


@dataclass(frozen=True)
class CandidateStory:
    story_id: int
    item_count: int
    #: (title, title-only embedding as float32) per member.
    members: tuple[tuple[str, "array[float]"], ...]
    #: Its world (db/045, db/051): 'tech', 'screening' or 'main' (Home and
    #: Sports). Only an item of the same world may join it.
    world: str = "main"
    #: Each member's content_items.id, in the order of `members` (the
    #: in-memory cache keys on them; empty from a stub).
    item_ids: tuple[int, ...] = ()

    @property
    def tech(self) -> bool:
        return self.world == "tech"


def feed_candidates(hours: int, *, is_test: bool = False, since: datetime | None = None,
                    skip: Sequence[int] = (), meter: list[int] | None = None,
                    conn: psycopg.Connection | None = None) -> list[CandidateStory]:
    """Rows are read one at a time (no fetchall), each vector parsed straight
    into float32, so the text rows and the parsed vectors are never all held
    at once in Python objects. `since` (database time) keeps only members
    fetched after it, `skip` leaves out item ids the caller already holds:
    the cache's incremental read (feed/candidates.py). `meter`, when given,
    gets the approximate bytes read added to its first element (the text of
    every fetched value)."""
    stories: dict[int, tuple[int, str, list[tuple[str, array[float]]], list[int]]] = {}
    read = 0
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute(FEED_CANDIDATES_SQL, {"is_test": is_test, "hours": hours, "since": since, "skip": list(skip)},
                    binary=True)
        for sid, count, title, vec, world, item_id in cur:
            read += _row_bytes((sid, count, title, vec, world, item_id))
            s = stories.setdefault(sid, (count, str(world), [], []))
            s[2].append((title, _vec_array(vec)))
            s[3].append(int(item_id))
    if meter is not None:
        meter[0] += read
    return [CandidateStory(sid, count, tuple(members), world, tuple(ids))
            for sid, (count, world, members, ids) in stories.items()]


@dataclass(frozen=True)
class CandidateWindow:
    #: The database's clock when the window was read.
    db_now: datetime
    #: story id -> (item count, world) for every story first seen in the window.
    stories: dict[int, tuple[int, str]]


def feed_candidate_window(hours: int, *, is_test: bool = False, meter: list[int] | None = None,
                          conn: psycopg.Connection | None = None) -> CandidateWindow:
    """FEED_CANDIDATE_WINDOW_SQL: the window's stories, no vectors."""
    out: dict[int, tuple[int, str]] = {}
    read = 0
    with _brief_conn(conn) as c, c.cursor() as cur:
        db_now = c.execute("SELECT now()").fetchone()[0]
        cur.execute(FEED_CANDIDATE_WINDOW_SQL, {"is_test": is_test, "hours": hours})
        for sid, count, world in cur:
            read += _row_bytes((sid, count, world))
            out[int(sid)] = (int(count), str(world))
    if meter is not None:
        meter[0] += read
    return CandidateWindow(db_now, out)


def _row_bytes(values: Sequence[Any]) -> int:
    """Approximate wire bytes of a fetched row: a binary halfvec (an array
    from _HalfvecBinaryLoader) at its wire size, 4 + 2 a dimension; anything
    else at its text length. str() of a float32 array is ~20 characters a
    dimension, which overstated the boot load 8x (26 MB logged, 3.2 MB on
    the wire by core/egress.py, 2026-10-16)."""
    return sum(4 + 2 * len(v) if isinstance(v, array) else len(str(v)) for v in values if v is not None)


@dataclass(frozen=True)
class SimilarityRow:
    story_id: int
    #: 'would_join' (db/058): the shadow rule's pair, logged and never joined.
    kind: Literal["join", "near_miss", "cap_overflow", "would_join"]
    cosine: float
    fuzz: float
    joined_by: str | None = None


def _log_similarity(c: psycopg.Connection, item_id: int, rows: Sequence[SimilarityRow]) -> None:
    for r in rows:
        c.execute(
            """
            INSERT INTO feed_similarity_log (item_id, story_id, kind, cosine, fuzz, joined_by)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (item_id, r.story_id, r.kind, max(-1.0, min(1.0, r.cosine)), r.fuzz, r.joined_by),
        )


def _insert_item(c: psycopg.Connection, source: FeedSource, it: FeedItemIn, story_id: int,
                 vector: Sequence[float], title_vector: Sequence[float]) -> int | None:
    row = c.execute(
        """
        INSERT INTO content_items (source_id, external_id, url, google_url, title, teaser,
                                   published_at, fetched_at, story_id, embedding, title_embedding,
                                   decode_failed, is_test, published_precision, backfill)
        VALUES (%s, %s, %s, %s, %s, %s, LEAST(%s, now()), now(), %s, %s::extensions.halfvec,
                %s::extensions.halfvec, %s, %s, %s, %s)
        ON CONFLICT DO NOTHING
        RETURNING id
        """,
        (source.id, it.external_id, it.url, it.google_url, it.title, it.teaser, it.published_at,
         story_id, _vec_text(vector), _vec_text(title_vector), it.decode_failed, source.is_test,
         it.precision, it.backfill),
    ).fetchone()
    return int(row[0]) if row else None


def feed_new_story(source: FeedSource, it: FeedItemIn, vector: Sequence[float],
                   title_vector: Sequence[float], *,
                   filtered_reason: str | None, seed: tuple[float, int] | None,
                   near_misses: Sequence[SimilarityRow] = (),
                   conn: psycopg.Connection | None = None) -> tuple[int, int] | None:
    """Found a story with this item as its first member (and lead, when it has
    a url). One transaction. Returns (story id, item id), or None when the
    item turned out to exist already (a race on the exact-dedupe keys)."""
    try:
        return _new_story(source, it, vector, title_vector, filtered_reason=filtered_reason, seed=seed,
                          near_misses=near_misses, conn=conn)
    except _ItemExists:
        return None


class _ItemExists(Exception):
    """Raised inside the transaction to roll back a story whose item already existed."""


def _new_story(source: FeedSource, it: FeedItemIn, vector: Sequence[float],
               title_vector: Sequence[float], *,
               filtered_reason: str | None, seed: tuple[float, int] | None,
               near_misses: Sequence[SimilarityRow], conn: psycopg.Connection | None) -> tuple[int, int]:
    with _brief_conn(conn) as c, c.transaction():
        story_id = c.execute(
            """
            INSERT INTO stories (pillars, sport, title, centroid, filtered_reason, seed_score,
                                 seed_rule_id, is_test)
            VALUES (%s, %s, %s, %s::extensions.halfvec, %s, %s, %s, %s)
            RETURNING id
            """,
            (list(source.pillars), source.sport, it.title, _vec_text(vector), filtered_reason,
             seed[0] if seed else None, seed[1] if seed else None, source.is_test),
        ).fetchone()[0]
        item_id = _insert_item(c, source, it, story_id, vector, title_vector)
        if item_id is None:
            # Nothing to found: undo the story (same transaction, so nothing leaks).
            raise _ItemExists()
        if it.url is not None:
            c.execute("UPDATE stories SET lead_item_id = %s WHERE id = %s", (item_id, story_id))
        _log_similarity(c, item_id, near_misses)
    return story_id, item_id


def feed_join_story(source: FeedSource, it: FeedItemIn, vector: Sequence[float],
                    title_vector: Sequence[float], story_id: int, *,
                    seed: tuple[float, int] | None, logged: Sequence[SimilarityRow],
                    conn: psycopg.Connection | None = None) -> int | None:
    """Add this item to `story_id`: running-mean centroid, count, last seen,
    pillars union, sport if unset, best seed score, and the lead (lowest
    source priority, then earliest published, then lowest id; url required).
    The story's title follows its lead. One transaction, the story row locked.
    Returns the item id, or None when the item already existed."""
    with _brief_conn(conn) as c, c.transaction():
        _binary_vectors(c)
        row = c.execute(
            "SELECT centroid, item_count FROM stories WHERE id = %s FOR UPDATE", (story_id,), binary=True
        ).fetchone()
        if row is None:
            raise LedgerError(f"story {story_id} vanished before the join")
        centroid, count = _vec_parse(row[0]) or tuple(vector), int(row[1])
        item_id = _insert_item(c, source, it, story_id, vector, title_vector)
        if item_id is None:
            return None
        mean = [(a * count + b) / (count + 1) for a, b in zip(centroid, vector)]
        c.execute(
            """
            UPDATE stories
               SET centroid = %(mean)s::extensions.halfvec,
                   item_count = item_count + 1,
                   last_seen_at = greatest(last_seen_at, now()),
                   pillars = ARRAY(SELECT DISTINCT unnest(pillars || %(pillars)s::text[]) ORDER BY 1),
                   sport = coalesce(sport, %(sport)s),
                   seed_score = CASE WHEN %(seed)s::real IS NOT NULL
                                      AND (seed_score IS NULL OR %(seed)s::real > seed_score)
                                     THEN %(seed)s::real ELSE seed_score END,
                   seed_rule_id = CASE WHEN %(seed)s::real IS NOT NULL
                                        AND (seed_score IS NULL OR %(seed)s::real > seed_score)
                                       THEN %(seed_rule)s ELSE seed_rule_id END
             WHERE id = %(story)s
            """,
            {"mean": _vec_text(mean), "pillars": list(source.pillars), "sport": source.sport,
             "seed": seed[0] if seed else None, "seed_rule": seed[1] if seed else None, "story": story_id},
        )
        c.execute(STORY_LEAD_SQL, {"story": story_id})
        _log_similarity(c, item_id, logged)
    return item_id


#: The lead: the best linkable member by (priority, published, id). The
#: story's title follows its lead. Used by a join and by a late decode.
STORY_LEAD_SQL: Final = """
    UPDATE stories st
       SET lead_item_id = best.id, title = best.title
      FROM (SELECT i.id, i.title
              FROM content_items i JOIN sources s ON s.id = i.source_id
             WHERE i.story_id = %(story)s AND i.url IS NOT NULL
             ORDER BY s.priority, i.published_at, i.id
             LIMIT 1) best
     WHERE st.id = %(story)s AND st.lead_item_id IS DISTINCT FROM best.id
"""

#: Google News items whose link failed to decode at ingest, still url NULL
#: (db/103): the fewest tries first, then the newest, fetched within `days`
#: and at least `min_age_min` ago. A seeded item (no story) is never shown,
#: so never retried.
FEED_REDECODE_DUE_SQL: Final = """
    SELECT id, google_url FROM content_items
     WHERE url IS NULL AND decode_failed AND google_url IS NOT NULL AND story_id IS NOT NULL
       AND is_test = %(is_test)s AND redecode_attempts < %(max_attempts)s
       AND fetched_at > now() - make_interval(days => %(days)s)
       AND fetched_at < now() - make_interval(mins => %(min_age_min)s)
     ORDER BY redecode_attempts, fetched_at DESC, id
     LIMIT %(limit)s
"""


def feed_redecode_due(limit: int, max_attempts: int, days: int, min_age_min: int, *, is_test: bool = False,
                      conn: psycopg.Connection | None = None) -> list[tuple[int, str]]:
    """Items to try decoding again (db/103), as (id, google_url). Real items
    only unless is_test (tests_live)."""
    with _brief_conn(conn) as c:
        rows = c.execute(FEED_REDECODE_DUE_SQL, {"limit": limit, "max_attempts": max_attempts, "days": days,
                                                 "min_age_min": min_age_min, "is_test": is_test}).fetchall()
    return [(int(r[0]), str(r[1])) for r in rows]


def feed_redecode_failed(item_id: int, *, conn: psycopg.Connection | None = None) -> None:
    """One more failed try on a still-undecoded item (db/103)."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute("UPDATE content_items SET redecode_attempts = redecode_attempts + 1"
                  " WHERE id = %s AND url IS NULL AND decode_failed", (item_id,))


#: feed_redecoded's answers: "lead" (the item became its story's lead),
#: "member" (decoded; another item still leads), "duplicate" (the url is
#: already another item's: one try spent, the item stays url NULL), "gone"
#: (already decoded, or no such item).
REDECODE_OUTCOMES: Final = ("lead", "member", "duplicate", "gone")


def feed_redecoded(item_id: int, url: str, *, conn: psycopg.Connection | None = None) -> str:
    """Store a late decode (db/103) and recompute the story's lead, in one
    transaction. A url another item already holds (the unique index) is a
    duplicate: the item keeps url NULL and the try is counted."""
    with _brief_conn(conn) as c, c.transaction():
        row = c.execute("SELECT story_id FROM content_items WHERE id = %s AND url IS NULL AND decode_failed"
                        " FOR UPDATE", (item_id,)).fetchone()
        if row is None:
            return "gone"
        story_id = row[0]
        if c.execute("SELECT EXISTS (SELECT 1 FROM content_items WHERE url = %s)", (url,)).fetchone()[0]:
            c.execute("UPDATE content_items SET redecode_attempts = redecode_attempts + 1 WHERE id = %s",
                      (item_id,))
            return "duplicate"
        c.execute("UPDATE content_items SET url = %s, decode_failed = false, redecoded_at = now(),"
                  " redecode_attempts = redecode_attempts + 1 WHERE id = %s", (url, item_id))
        if story_id is None:
            return "member"
        c.execute(STORY_LEAD_SQL, {"story": story_id})
        lead = c.execute("SELECT lead_item_id FROM stories WHERE id = %s", (story_id,)).fetchone()[0]
    return "lead" if lead == item_id else "member"


# ------------------------------------------------------------ monitor alerts

def monitor_alert_state(alert: str, *, conn: psycopg.Connection | None = None) -> bool | None:
    """A one-push alert's sent state (db/103): True sent, False re-armed, None never recorded."""
    with _brief_conn(conn) as c:
        row = c.execute("SELECT alerted FROM monitor_alerts WHERE alert = %s", (alert,)).fetchone()
    return None if row is None else bool(row[0])


def monitor_alert_set(alert: str, alerted: bool, *, conn: psycopg.Connection | None = None) -> None:
    """Record a one-push alert as sent or re-armed (db/103)."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(
            """
            INSERT INTO monitor_alerts (alert, alerted) VALUES (%s, %s)
            ON CONFLICT (alert) DO UPDATE SET alerted = EXCLUDED.alerted, changed_at = now()
             WHERE monitor_alerts.alerted IS DISTINCT FROM EXCLUDED.alerted
            """,
            (alert, alerted),
        )


@dataclass(frozen=True)
class SummaryJob:
    story_id: int
    title: str
    teaser: str | None
    source_name: str
    sport: str | None
    attempts: int
    source_slug: str = ""
    #: For the rank order (feed/summarize.order_by_rank, owner 2026-10-14):
    #: the story's pillars, its centroid (float32), the lead's published time,
    #: and whether its title names a followed person or derived team.
    pillars: tuple[str, ...] = ()
    vec: Sequence[float] = ()
    published_at: datetime | None = None
    followed: bool = False


#: The summarizer's CANDIDATE POOL (owner, 2026-10-14: each run takes its
#: stories in For you rank order, feed/summarize.order_by_rank; this SQL
#: order is the pool's and the tie-break): kept, real, linkable stories not
#: yet summarized and with a try left. FIRST the stories whose title names a followed person or
#: a derived team (`priority`, a POSIX regex from feed/rank.priority_pattern;
#: owner decision 10, 2026-10-12: moves are read only from summaries), THEN
#: newest PUBLISHED first: the order Home shows them in (v_feed_stories by
#: lead_published_at). Ordering by first_seen_at instead summarized an
#: arbitrary slice of a big ingest, where every story shares one first-seen
#: time: after the 2026-10-12 re-ingest only 1 of Home's first 30 cards had a
#: summary.
FEED_SUMMARY_QUEUE_SQL: Final = """
    SELECT st.id, st.title, i.teaser, s.name, st.sport, st.summary_attempts, s.slug,
           st.pillars, CASE WHEN %(vectors)s THEN st.centroid END, i.published_at,
           coalesce(lower(st.title) ~ %(priority)s::text, false)
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE st.summary IS NULL AND st.filtered_reason IS NULL AND NOT st.is_test
       AND st.summary_attempts < %(max_attempts)s
       AND NOT ('tech' = ANY (st.pillars)) AND NOT ('screening' = ANY (st.pillars))
     ORDER BY coalesce(lower(st.title) ~ %(priority)s::text, false) DESC, i.published_at DESC, st.id DESC
     LIMIT %(limit)s
"""

#: The TECH summary queue (db/045; feed/tech.py): kept, real, linkable tech
#: stories not yet summarized, with a try left. OFFICIAL FIRST (the owner's
#: speed rule: an official item is summarized in the cycle it was found),
#: then newest published. The Home/Sports queue above leaves tech out.
FEED_TECH_SUMMARY_QUEUE_SQL: Final = """
    SELECT st.id, st.title, i.teaser, s.name, s.official, st.summary_attempts,
           i.backfill, i.published_at, i.fetched_at, s.slug, CASE WHEN %(vectors)s THEN st.centroid END,
           i.published_precision
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE st.summary IS NULL AND st.filtered_reason IS NULL AND NOT st.is_test
       AND st.summary_attempts < %(max_attempts)s
       AND 'tech' = ANY (st.pillars)
     ORDER BY s.official DESC, i.published_at DESC, st.id DESC
     LIMIT %(limit)s
"""


@dataclass(frozen=True)
class TechSummaryJob:
    story_id: int
    title: str
    teaser: str | None
    source_name: str
    official: bool
    attempts: int
    #: The lead item (db/046 push eligibility): a first-fetch backfill, when
    #: it was published, and when it was first seen.
    backfill: bool = False
    published_at: datetime | None = None
    first_seen_at: datetime | None = None
    #: For the rank order: the lead source's slug and the story's centroid.
    source_slug: str = ""
    vec: Sequence[float] = ()
    #: The lead item's published_precision; 'none' (undated) never pushes (db/048).
    precision: str = "time"


def feed_tech_summary_queue(limit: int, max_attempts: int, *, vectors: bool = False,
                            conn: psycopg.Connection | None = None) -> list[TechSummaryJob]:
    """`vectors`: with each centroid (binary). Off by default (egress fix 3):
    the order needs them only when there is more work than room
    (feed/tech.py; feed_story_centroids fetches them then)."""
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute(FEED_TECH_SUMMARY_QUEUE_SQL, {"limit": limit, "max_attempts": max_attempts, "vectors": vectors},
                    binary=True)
        return [TechSummaryJob(int(r[0]), r[1], r[2], r[3], bool(r[4]), int(r[5]), bool(r[6]), r[7], r[8],
                               r[9] or "", _vec_array(r[10]) or array("f"), r[11] or "time") for r in cur]


#: The 48-hour retirement (owner, 2026-10-14): a kept story first seen more
#: than `hours` ago that never got a summary leaves the queue as
#: headline-only, the way Chat 3 retires a story out of attempts
#: (summary_attempts = max). summarized_at stays NULL, so no daily cap counts
#: it; feed_score then scores it like any retired story.
FEED_RETIRE_STALE_SQL: Final = """
    UPDATE stories SET summary_attempts = %(max_attempts)s
     WHERE summary IS NULL AND filtered_reason IS NULL AND NOT is_test
       AND summary_attempts < %(max_attempts)s AND lead_item_id IS NOT NULL
       AND first_seen_at <= now() - make_interval(hours => %(hours)s)
       AND ('tech' = ANY (pillars)) = %(tech)s
       AND NOT ('screening' = ANY (pillars))
"""


def feed_retire_stale(hours: int, max_attempts: int, *, tech: bool,
                      conn: psycopg.Connection | None = None) -> int:
    """Retire this pillar group's unsummarized stories older than `hours`.
    Returns rows retired."""
    with _brief_conn(conn) as c, c.transaction():
        return c.execute(FEED_RETIRE_STALE_SQL, {"hours": hours, "max_attempts": max_attempts, "tech": tech}).rowcount

_LOCAL_DAY_START = """
    (date_trunc('day', now() AT TIME ZONE coalesce((SELECT timezone FROM app_settings), 'America/Chicago'))
     AT TIME ZONE coalesce((SELECT timezone FROM app_settings), 'America/Chicago'))
"""


def feed_summary_queue(limit: int, max_attempts: int, priority: str | None = None, *, vectors: bool = False,
                       conn: psycopg.Connection | None = None) -> list[SummaryJob]:
    """`priority` None: publish order only. Streamed row by row. `vectors`:
    with each centroid (binary, float32). Off by default (egress fix 3): the
    rank order needs them only when the pool is bigger than the run's room
    (feed/summarize.py; feed_story_centroids fetches them then)."""
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute(FEED_SUMMARY_QUEUE_SQL,
                    {"limit": limit, "max_attempts": max_attempts, "priority": priority, "vectors": vectors},
                    binary=True)
        return [SummaryJob(int(r[0]), r[1], r[2], r[3], r[4], int(r[5]), r[6], tuple(r[7]),
                           _vec_array(r[8]) or array("f"), r[9], bool(r[10])) for r in cur]


def feed_story_centroids(ids: Sequence[int], *,
                         conn: psycopg.Connection | None = None) -> "dict[int, array[float]]":
    """story id -> centroid (float32, binary): the summarizers' rank order
    when there is more work than room (egress fix 3)."""
    out: dict[int, array[float]] = {}
    if not ids:
        return out
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute("SELECT id, centroid FROM stories WHERE id = ANY (%s) AND centroid IS NOT NULL",
                    (list(ids),), binary=True)
        for sid, vec in cur:
            out[int(sid)] = _vec_array(vec)
    return out


#: The summary backlog the health monitor watches (owner, 2026-10-12): kept,
#: real stories still waiting for a summary (a try left) that were first seen
#: more than `min_age_h` hours ago. Trailers (db/051) are never summarized,
#: so they are never a backlog. Nor is a story with no lead item (owner, Nov
#: 30): the summary queue joins through it and the 48-hour retirement requires
#: it, so such a story is never tried and never retired. 203 of them (Nov
#: 15-24) held this count just over 200, and every redeploy more than 24 h
#: after the last push sent "Feed summaries are behind" again (Nov 24, 25, 30).
FEED_SUMMARY_BACKLOG_SQL: Final = """
    SELECT count(*) FROM stories
     WHERE summary IS NULL AND filtered_reason IS NULL AND NOT is_test
       AND lead_item_id IS NOT NULL
       AND summary_attempts < %(max_attempts)s
       AND first_seen_at < now() - make_interval(hours => %(min_age_h)s)
       AND NOT ('screening' = ANY (pillars))
"""


def feed_summary_backlog(min_age_h: int, max_attempts: int, *,
                         conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute(FEED_SUMMARY_BACKLOG_SQL,
                             {"min_age_h": min_age_h, "max_attempts": max_attempts}).fetchone()[0])


#: Real HOME and SPORTS stories sent to Haiku since local midnight (each
#: counted once, whether or not its summary was accepted). Tech has its own
#: count (owner, 2026-10-14: separate caps per pillar group). The FROM/WHERE
#: is its own constant so tests_live counts its own stories through the same
#: text (`AND st.id = ANY(...)`): the whole day moves under the summarizer.
FEED_HOME_TODAY_FROM: Final = f"""
      FROM stories st
     WHERE NOT st.is_test AND NOT ('tech' = ANY (st.pillars))
       AND st.summarized_at >= {_LOCAL_DAY_START}
"""
FEED_HOME_TODAY_SQL: Final = "SELECT count(*)" + FEED_HOME_TODAY_FROM


def feed_summarized_today(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute(FEED_HOME_TODAY_SQL).fetchone()[0])


#: Tech's own daily count (owner, 2026-10-14): COMMUNITY tech stories sent to
#: Haiku since local midnight. Official ones are never held by a daily cap,
#: so they are not counted.
FEED_TECH_COMMUNITY_TODAY_FROM: Final = f"""
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE NOT st.is_test AND 'tech' = ANY (st.pillars) AND NOT s.official
       AND st.summarized_at >= {_LOCAL_DAY_START}
"""
FEED_TECH_COMMUNITY_TODAY_SQL: Final = "SELECT count(*)" + FEED_TECH_COMMUNITY_TODAY_FROM


def feed_tech_community_summarized_today(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute(FEED_TECH_COMMUNITY_TODAY_SQL).fetchone()[0])


@dataclass(frozen=True)
class SummaryOut:
    story_id: int
    #: None: the attempt failed validation; only the attempt is counted.
    summary: str | None
    entities: tuple[str, ...] = ()
    topics: tuple[str, ...] = ()
    sport: str | None = None
    #: Retired (owner, 2026-10-20): the summarizer no longer classifies drops;
    #: stories.drop_category keeps what earlier summaries wrote (coalesce).
    drop: str | None = None
    #: Retired with drop: never set by the summarizer.
    filtered_reason: str | None = None
    #: Attempts this run used: 1, or 2 with the same-run targeted retry.
    attempts: int = 1
    #: A multi-sport source (sources.toml sport_from = "model", owner D8): the
    #: summarizer's sport replaces the story's; the story keeps its own when
    #: the summarizer said none. Otherwise the story's own sport wins.
    sport_from_model: bool = False
    #: The /news category (feed/category.py, db/042). Kept if already set.
    category: str | None = None
    #: Tech only (feed/tech.py, db/045): the answer to the free-credits
    #: question. Kept if already set.
    claimable: bool | None = None


def feed_save_summaries(results: Sequence[SummaryOut], ai_usage_id: int | None, *,
                        conn: psycopg.Connection | None = None) -> None:
    """One transaction for a group's results. Every story gets an attempt
    counted and summarized_at stamped; accepted ones get their summary."""
    with _brief_conn(conn) as c, c.transaction():
        for r in results:
            if r.summary is None:
                c.execute(
                    """
                    UPDATE stories SET summary_attempts = least(summary_attempts + %s, 5), summarized_at = now()
                     WHERE id = %s
                    """,
                    (r.attempts, r.story_id),
                )
                continue
            # A repo story keeps its GitHub topics (db/049, feed/repos.py):
            # they are what a Not interested on a repo trains.
            c.execute(
                """
                UPDATE stories
                   SET summary = %s, entities = %s,
                       topics = CASE WHEN category = 'repos' AND cardinality(topics) > 0 THEN topics ELSE %s END,
                       sport = CASE WHEN %s THEN coalesce(%s, sport) ELSE coalesce(sport, %s) END,
                       category = coalesce(category, %s),
                       claimable_offer = coalesce(claimable_offer, %s),
                       drop_category = coalesce(%s, drop_category), filtered_reason = coalesce(filtered_reason, %s),
                       summary_attempts = least(summary_attempts + %s, 5), summarized_at = now(),
                       ai_usage_id = %s
                 WHERE id = %s
                """,
                (r.summary, list(r.entities), list(r.topics), r.sport_from_model, r.sport, r.sport,
                 r.category, r.claimable, r.drop, r.filtered_reason, r.attempts, ai_usage_id, r.story_id),
            )


@dataclass(frozen=True)
class SummaryRejection:
    """One refused or missing summary (db/058 summary_rejections)."""
    story_id: int
    #: The story's attempt number this was: 1 or 2 (MAX_ATTEMPTS).
    attempt: int
    #: "copy: …", "invalid: …" or "missing: …" (feed/summarize.py results_for).
    reason: str


def feed_record_summary_rejections(rows: Sequence[SummaryRejection], *,
                                   conn: psycopg.Connection | None = None) -> int:
    """Append each rejection (db/058, append-only). Returns rows written."""
    if not rows:
        return 0
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany("INSERT INTO summary_rejections (story_id, attempt, reason) VALUES (%s, %s, %s)",
                        [(r.story_id, max(1, min(r.attempt, 9)), r.reason[:500]) for r in rows])
    return len(rows)


# ---------------------------------------------------------------------------
# The free-credits push (db/045 tech_credit_pushes; feed/tech.py). The cap
# (3 a Chicago day) and the never-twice rule are the database's: its trigger
# refuses a 4th and a repeat. The worker asks first, under the trigger's own
# advisory lock, then pushes and records in the same transaction, so a push
# that raises records nothing and a refused one is never sent.
# ---------------------------------------------------------------------------

_TECH_PUSH_LOCK = "SELECT pg_advisory_xact_lock(hashtext('tech_credit_pushes'))"


def tech_credit_push(story_id: int, send: Callable[[], int | None], *,
                     conn: psycopg.Connection | None = None) -> int | None:
    """One real free-credits push for a story, or None when the cap is
    reached or the story was pushed already. `send()` pushes and returns the
    notification id; it runs only once the database has said yes."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(_TECH_PUSH_LOCK)
        if not c.execute("SELECT tech_credit_push_allowed(%s)", (story_id,)).fetchone()[0]:
            return None
        notification_id = send()
        return int(c.execute(
            "INSERT INTO tech_credit_pushes (story_id, notification_id) VALUES (%s, %s) RETURNING id",
            (story_id, notification_id)).fetchone()[0])


def tech_credit_test_push(story_id: int, send: Callable[[], int | None], *,
                          conn: psycopg.Connection | None = None) -> int:
    """A forced TEST push (scripts/tech_test_push.py): recorded is_test, never
    counted toward the cap, may repeat."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(_TECH_PUSH_LOCK)
        notification_id = send()
        return int(c.execute(
            "INSERT INTO tech_credit_pushes (story_id, notification_id, is_test) VALUES (%s, %s, true) RETURNING id",
            (story_id, notification_id)).fetchone()[0])


def tech_credit_push_room(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute("SELECT tech_credit_push_room()").fetchone()[0])


def tech_story_for_test_push(story_id: int | None = None, *,
                             conn: psycopg.Connection | None = None) -> tuple[int, str, str | None] | None:
    """(id, title, summary) of a real, kept, linkable tech story: `story_id`
    if it is one, else the newest summarized one, pricing_credits first."""
    with _brief_conn(conn) as c:
        row = c.execute(
            """
            SELECT v.id, v.title, v.summary FROM v_feed_stories v
             WHERE 'tech' = ANY (v.pillars) AND (%(id)s::bigint IS NULL OR v.id = %(id)s::bigint)
               AND (%(id)s::bigint IS NOT NULL OR v.summary IS NOT NULL)
             ORDER BY (v.category = 'pricing_credits') DESC NULLS LAST, v.first_seen_at DESC, v.id DESC
             LIMIT 1
            """, {"id": story_id}).fetchone()
    return (int(row[0]), row[1], row[2]) if row else None


#: The one-off categorize pass (db/042; feed/categorize.py, owner
#: 2026-10-12 23:38): kept, real Home stories with no category yet, with
#: what Haiku reads (headline, summary when there is one, outlet).
FEED_UNCATEGORIZED_SQL: Final = """
    SELECT st.id, st.title, st.summary, s.name, st.sport, st.entities
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE NOT st.is_test AND st.filtered_reason IS NULL AND st.category IS NULL
       AND 'home' = ANY (st.pillars)
     ORDER BY st.id
"""


@dataclass(frozen=True)
class CategorizeJob:
    story_id: int
    title: str
    summary: str | None
    source_name: str
    #: stories.sport: with one, the business-of-sports question decides
    #: (category.decide).
    sport: str | None = None
    #: stories.entities as the summary named them (category.sports_entity).
    entities: tuple[str, ...] = ()


def feed_uncategorized_home_stories(*, conn: psycopg.Connection | None = None) -> list[CategorizeJob]:
    with _brief_conn(conn) as c:
        return [CategorizeJob(int(r[0]), r[1], r[2], r[3], r[4], tuple(r[5] or ()))
                for r in c.execute(FEED_UNCATEGORIZED_SQL).fetchall()]


#: Every real sports league, team, program, tour and broadcaster (db/044),
#: by name and alias, lowercased: what category.sports_entity matches a
#: story's entities to (owner, 2026-10-13). People and companies are out.
FEED_SPORTS_ENTITY_NAMES_SQL: Final = """
    SELECT lower(e.name) FROM entities e
     WHERE NOT e.is_test AND e.kind IN ('league', 'team', 'program', 'tour', 'broadcaster')
    UNION
    SELECT a FROM entities e, unnest(e.aliases) AS a
     WHERE NOT e.is_test AND e.kind IN ('league', 'team', 'program', 'tour', 'broadcaster')
"""


def feed_sports_entity_names(*, conn: psycopg.Connection | None = None) -> frozenset[str]:
    with _brief_conn(conn) as c:
        return frozenset(" ".join(str(r[0]).split()) for r in c.execute(FEED_SPORTS_ENTITY_NAMES_SQL).fetchall())


def feed_set_categories(pairs: Sequence[tuple[int, str]], *, conn: psycopg.Connection | None = None) -> int:
    """Set each story's category, only where it is still NULL (a re-run, or a
    summary that categorized the story meanwhile, never changes one). One
    transaction. Returns rows written."""
    written = 0
    with _brief_conn(conn) as c, c.transaction():
        for sid, category in pairs:
            written += c.execute("UPDATE stories SET category = %s WHERE id = %s AND category IS NULL",
                                 (category, sid)).rowcount
    return written


#: The re-run's id set (owner, 2026-10-13: sports_business and betting under
#: the tightened definitions): kept, real Home stories now in the named
#: categories, with their current category, read once before any call.
FEED_CATEGORIZED_SQL: Final = """
    SELECT st.id, st.title, st.summary, s.name, st.sport, st.entities, st.category
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE NOT st.is_test AND st.filtered_reason IS NULL AND st.category = ANY (%s)
       AND 'home' = ANY (st.pillars)
     ORDER BY st.id
"""


def feed_category_jobs(categories: Sequence[str], *, conn: psycopg.Connection | None = None
                       ) -> list[tuple[CategorizeJob, str]]:
    """(job, its category now) for every story in `categories`."""
    with _brief_conn(conn) as c:
        return [(CategorizeJob(int(r[0]), r[1], r[2], r[3], r[4], tuple(r[5] or ())), r[6])
                for r in c.execute(FEED_CATEGORIZED_SQL, (list(categories),)).fetchall()]


#: The business-of-sports re-run's CANDIDATES (owner, 2026-10-13): kept,
#: real, categorized Home stories with a sport, or now in sports_business,
#: film_music or other. Betting is left out (its own chip). The id set is
#: these filtered by category.decide's gate on the current category
#: (categorize.money_set: film_music and other need a sports entity).
FEED_MONEY_SET_SQL: Final = """
    SELECT st.id, st.title, st.summary, s.name, st.sport, st.entities, st.category
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE NOT st.is_test AND st.filtered_reason IS NULL AND st.category IS NOT NULL
       AND st.category <> 'betting'
       AND (st.sport IS NOT NULL OR st.category IN ('sports_business', 'film_music', 'other'))
       AND 'home' = ANY (st.pillars)
     ORDER BY st.id
"""


#: A re-run over named stories (owner, 2026-10-13: the shipped README's
#: misfits): kept, real, categorized Home stories with these ids.
FEED_JOBS_BY_ID_SQL: Final = """
    SELECT st.id, st.title, st.summary, s.name, st.sport, st.entities, st.category
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE NOT st.is_test AND st.filtered_reason IS NULL AND st.category IS NOT NULL
       AND 'home' = ANY (st.pillars) AND st.id = ANY (%s)
     ORDER BY st.id
"""


def feed_category_jobs_by_id(ids: Sequence[int], *, conn: psycopg.Connection | None = None
                             ) -> list[tuple[CategorizeJob, str]]:
    """(job, its category now) for each named story that qualifies."""
    with _brief_conn(conn) as c:
        return [(CategorizeJob(int(r[0]), r[1], r[2], r[3], r[4], tuple(r[5] or ())), r[6])
                for r in c.execute(FEED_JOBS_BY_ID_SQL, (list(ids),)).fetchall()]


def feed_money_jobs(*, conn: psycopg.Connection | None = None) -> list[tuple[CategorizeJob, str]]:
    """(job, its category now): the business-of-sports re-run's candidates."""
    with _brief_conn(conn) as c:
        return [(CategorizeJob(int(r[0]), r[1], r[2], r[3], r[4], tuple(r[5] or ())), r[6])
                for r in c.execute(FEED_MONEY_SET_SQL).fetchall()]


def feed_recategorize(moves: Sequence[tuple[int, str, str]], *, conn: psycopg.Connection | None = None) -> int:
    """(story id, old, new): set `new` only where the category is still `old`
    (compare-and-set: one changed meanwhile, by a summary or by hand, is left
    alone). One transaction. Returns rows written."""
    written = 0
    with _brief_conn(conn) as c, c.transaction():
        for sid, old, new in moves:
            written += c.execute("UPDATE stories SET category = %s WHERE id = %s AND category = %s",
                                 (new, sid, old)).rowcount
    return written


#: The nightly prune, in order; tests_live runs these texts. A story with ANY
#: reaction, named by a move proposal, or given a free-credits push is never
#: deleted (db/039, db/042, db/045: feed_reactions.story_id,
#: entity_link_proposals.story_id and tech_credit_pushes.story_id are ON
#: DELETE RESTRICT, so a delete that reached one would fail the whole prune;
#: every story delete here excludes them first).
#: Kept (unfiltered) stories go this long after they were last seen, unless
#: protected (owner, 2026-11-02: 21 days, was 90; the feed grows ~39 MB a
#: week on disk and nothing had ever been pruned under the 90-day rule).
KEPT_STORY_DAYS: Final = 21
FILTERED_STORY_DAYS: Final = 30

#: A story the prune never deletes: any reaction, a move proposal, a
#: free-credits push or a repo surfacing (each refuses the delete by FK), or
#: an item that is a title's trailer (title_trailers.item_id is ON DELETE
#: CASCADE, so deleting the story would silently take the trailer off its
#: title's page; owner, 2026-11-02, "protected stories never touched").
_PRUNE_PROTECTED: Final = """
           AND NOT EXISTS (SELECT 1 FROM feed_reactions r WHERE r.story_id = st.id)
           AND NOT EXISTS (SELECT 1 FROM entity_link_proposals p WHERE p.story_id = st.id)
           AND NOT EXISTS (SELECT 1 FROM tech_credit_pushes t WHERE t.story_id = st.id)
           AND NOT EXISTS (SELECT 1 FROM repo_surfacings rs WHERE rs.story_id = st.id)
           AND NOT EXISTS (SELECT 1 FROM content_items ci JOIN title_trailers tt ON tt.item_id = ci.id
                            WHERE ci.story_id = st.id)"""

#: The two story rules' age test alone (FROM stories st): what a rule would
#: take if nothing were protected. feed_prune counts the protected ones it
#: holds back against this (db/061 feed_prune_runs.held).
_PRUNE_STORY_AGE: Final = {
    "filtered_stories_deleted":
        f"st.filtered_reason IS NOT NULL AND st.last_seen_at < now() - interval '{FILTERED_STORY_DAYS} days'",
    # Kept stories, KEPT_STORY_DAYS after they were last seen, unless protected.
    "unreacted_stories_deleted":
        f"st.filtered_reason IS NULL AND st.last_seen_at < now() - interval '{KEPT_STORY_DAYS} days'",
}

#: The two story rules' WHERE (FROM stories st), shared by the prune and its dry run.
_PRUNE_STORY_WHERE: Final = {name: age + _PRUNE_PROTECTED for name, age in _PRUNE_STORY_AGE.items()}

FEED_PRUNE_SQL: Final = {
    "embeddings_cleared": """
        UPDATE content_items SET embedding = NULL, title_embedding = NULL
         WHERE (embedding IS NOT NULL OR title_embedding IS NOT NULL)
           AND fetched_at < now() - interval '72 hours'
    """,
    "filtered_stories_deleted": "DELETE FROM stories st WHERE " + _PRUNE_STORY_WHERE["filtered_stories_deleted"],
    "unreacted_stories_deleted": "DELETE FROM stories st WHERE " + _PRUNE_STORY_WHERE["unreacted_stories_deleted"],
    # Superseded scores (a newer row exists for the story and pillar) after 7 days.
    "story_scores_superseded_deleted": """
        DELETE FROM story_scores s
         WHERE s.scored_at < now() - interval '7 days'
           AND EXISTS (SELECT 1 FROM story_scores n
                        WHERE n.story_id = s.story_id AND n.pillar = s.pillar
                          AND (n.scored_at, n.id) > (s.scored_at, s.id))
    """,
    # Old profiles after 90 days; the latest per pillar always stays.
    "interest_profiles_deleted": """
        DELETE FROM interest_profiles p
         WHERE p.built_at < now() - interval '90 days'
           AND EXISTS (SELECT 1 FROM interest_profiles n
                        WHERE n.pillar = p.pillar AND (n.built_at, n.id) > (p.built_at, p.id))
    """,
    "seeded_items_deleted": """
        DELETE FROM content_items
         WHERE seeded AND fetched_at < now() - interval '30 days'
    """,
    "similarity_log_deleted": """
        DELETE FROM feed_similarity_log WHERE created_at < now() - interval '30 days'
    """,
}


class PruneCounts(dict):  # type: ignore[type-arg]
    """feed_prune's result: step -> rows its statement touched (the keys of
    FEED_PRUNE_SQL), plus what its feed_prune_runs row recorded."""
    deleted: dict[str, int]
    held: dict[str, dict[str, int]]
    run_id: int


#: Each story rule's protected stories, by protection, among those its age
#: test takes (_PRUNE_STORY_AGE): what the prune held back. A story can carry
#: more than one protection, so `stories` is the distinct count.
FEED_PRUNE_HELD_SQL: Final = """
    WITH aged AS (SELECT st.id FROM stories st WHERE {age}),
         f AS (SELECT a.id,
                      EXISTS (SELECT 1 FROM feed_reactions r WHERE r.story_id = a.id) AS reactions,
                      EXISTS (SELECT 1 FROM entity_link_proposals p WHERE p.story_id = a.id) AS move_proposals,
                      EXISTS (SELECT 1 FROM tech_credit_pushes t WHERE t.story_id = a.id) AS credit_pushes,
                      EXISTS (SELECT 1 FROM repo_surfacings rs WHERE rs.story_id = a.id) AS repo_surfacings,
                      EXISTS (SELECT 1 FROM content_items ci JOIN title_trailers tt ON tt.item_id = ci.id
                               WHERE ci.story_id = a.id) AS trailers
                 FROM aged a)
    SELECT count(*) FILTER (WHERE reactions OR move_proposals OR credit_pushes OR repo_surfacings OR trailers),
           count(*) FILTER (WHERE reactions), count(*) FILTER (WHERE move_proposals),
           count(*) FILTER (WHERE credit_pushes), count(*) FILTER (WHERE repo_surfacings),
           count(*) FILTER (WHERE trailers)
      FROM f
"""
HELD_KEYS: Final = ("stories", "reactions", "move_proposals", "credit_pushes", "repo_surfacings", "trailers")

#: The seeded-items step's cascade: the similarity rows of the items it deletes.
_PRUNE_SEEDED_SIMILARITY_SQL: Final = """
    SELECT count(*) FROM feed_similarity_log l
     WHERE l.item_id IN (SELECT id FROM content_items WHERE seeded AND fetched_at < now() - interval '30 days')
"""

#: Per-table totals (feed_prune_runs.deleted). Every table the prune deletes from.
PRUNE_TABLES: Final = ("stories", "content_items", "story_scores", "feed_similarity_log", "interest_profiles")


def feed_prune(*, conn: psycopg.Connection | None = None) -> PruneCounts:
    """The nightly prune, in one transaction, recorded in feed_prune_runs
    (db/061) in the same transaction: every table's deleted rows, cascades
    included, and each story rule's protected stories held back.

    A cascade cannot be counted by the DELETE, so each story step counts what
    will go with its stories (FEED_PRUNE_STORY_DRY_RUN_SQL) just before it
    runs. The steps run in order, each counting what is still there, so the
    per-table totals never count a row twice. A trailer link among them
    raises: a protected story was about to be deleted."""
    with _brief_conn(conn) as c, c.transaction():
        steps: dict[str, dict[str, int]] = {}
        held: dict[str, dict[str, int]] = {}
        out = PruneCounts()
        for name, sql in FEED_PRUNE_SQL.items():
            if name in _PRUNE_STORY_WHERE:
                held[name] = dict(zip(HELD_KEYS, (int(v) for v in c.execute(
                    FEED_PRUNE_HELD_SQL.format(age=_PRUNE_STORY_AGE[name])).fetchone())))
                # Lock the doomed set, so the count and the DELETE see the same rows.
                c.execute(f"SELECT count(*) FROM (SELECT st.id FROM stories st WHERE {_PRUNE_STORY_WHERE[name]}"
                          " FOR UPDATE) locked").fetchone()
                row = c.execute(FEED_PRUNE_STORY_DRY_RUN_SQL.format(where=_PRUNE_STORY_WHERE[name])).fetchone()
                will = dict(zip(STORY_DRY_RUN_TABLES, (int(v) for v in row)))
                if will.pop("protected_trailers"):
                    raise LedgerError(f"feed_prune {name}: would delete a title's trailer; refusing")
                n = c.execute(sql).rowcount
                if n != will["stories"]:
                    raise LedgerError(f"feed_prune {name}: counted {will['stories']} stories, deleted {n}")
                steps[name] = will
            elif name == "seeded_items_deleted":
                sim = int(c.execute(_PRUNE_SEEDED_SIMILARITY_SQL).fetchone()[0])
                n = c.execute(sql).rowcount
                steps[name] = {"content_items": n, "feed_similarity_log": sim}
            elif name == "embeddings_cleared":
                n = c.execute(sql).rowcount
            else:
                n = c.execute(sql).rowcount
                table = {"story_scores_superseded_deleted": "story_scores",
                         "interest_profiles_deleted": "interest_profiles",
                         "similarity_log_deleted": "feed_similarity_log"}[name]
                steps[name] = {table: n}
            out[name] = n
        out.deleted = {t: sum(s.get(t, 0) for s in steps.values()) for t in PRUNE_TABLES}
        out.held = held
        out.run_id = int(c.execute(
            """
            INSERT INTO feed_prune_runs (deleted, steps, held, embeddings_cleared)
            VALUES (%s, %s, %s, %s) RETURNING id
            """,
            (Jsonb(out.deleted), Jsonb(steps), Jsonb(held), out["embeddings_cleared"])).fetchone()[0])
        return out


#: One story rule's dry run: the stories it would delete and every row that
#: goes with them (content_items, story_scores and feed_similarity_log
#: cascade from stories; similarity rows also cascade from their item).
#: protected_trailers counts trailer links among them and must be 0.
#: SELECTs only. tests_live runs this exact text.
FEED_PRUNE_STORY_DRY_RUN_SQL: Final = """
    WITH doomed AS (SELECT st.id FROM stories st WHERE {where}),
         items AS (SELECT ci.id FROM content_items ci WHERE ci.story_id IN (SELECT id FROM doomed))
    SELECT (SELECT count(*) FROM doomed),
           (SELECT count(*) FROM items),
           (SELECT count(*) FROM story_scores s WHERE s.story_id IN (SELECT id FROM doomed)),
           (SELECT count(*) FROM feed_similarity_log l
             WHERE l.story_id IN (SELECT id FROM doomed) OR l.item_id IN (SELECT id FROM items)),
           (SELECT count(*) FROM title_trailers t WHERE t.item_id IN (SELECT id FROM items))
"""

#: The other steps' dry runs: the rows each would touch. SELECTs only.
FEED_PRUNE_OTHER_DRY_RUN_SQL: Final = {
    "embeddings_cleared": """
        SELECT count(*) FROM content_items
         WHERE (embedding IS NOT NULL OR title_embedding IS NOT NULL) AND fetched_at < now() - interval '72 hours'
    """,
    "story_scores_superseded_deleted": """
        SELECT count(*) FROM story_scores s
         WHERE s.scored_at < now() - interval '7 days'
           AND EXISTS (SELECT 1 FROM story_scores n WHERE n.story_id = s.story_id AND n.pillar = s.pillar
                         AND (n.scored_at, n.id) > (s.scored_at, s.id))
    """,
    "interest_profiles_deleted": """
        SELECT count(*) FROM interest_profiles p
         WHERE p.built_at < now() - interval '90 days'
           AND EXISTS (SELECT 1 FROM interest_profiles n WHERE n.pillar = p.pillar AND (n.built_at, n.id) > (p.built_at, p.id))
    """,
    "seeded_items_deleted": "SELECT count(*) FROM content_items WHERE seeded AND fetched_at < now() - interval '30 days'",
    "similarity_log_deleted": "SELECT count(*) FROM feed_similarity_log WHERE created_at < now() - interval '30 days'",
}

STORY_DRY_RUN_TABLES: Final = ("stories", "content_items", "story_scores", "feed_similarity_log",
                               "protected_trailers")


def feed_prune_dry_run(*, conn: psycopg.Connection | None = None) -> dict[str, dict[str, int]]:
    """What feed_prune would do now, by step and table, deleting nothing
    (SELECTs only, read-only transaction). The story steps count their
    cascades; the counts overlap where one row matches two steps (a story's
    similarity row older than 30 days), so they are not summed."""
    with _brief_conn(conn) as c, c.transaction():
        if conn is None:
            c.execute("SET TRANSACTION READ ONLY")
        out: dict[str, dict[str, int]] = {}
        for name, where in _PRUNE_STORY_WHERE.items():
            row = c.execute(FEED_PRUNE_STORY_DRY_RUN_SQL.format(where=where)).fetchone()
            out[name] = dict(zip(STORY_DRY_RUN_TABLES, (int(v) for v in row)))
        for name, sql in FEED_PRUNE_OTHER_DRY_RUN_SQL.items():
            out[name] = {"rows": int(c.execute(sql).fetchone()[0])}
    return out


# ---------------------------------------------------------------------------
# Feed ranking (db/039; feed/rank.py, feed/profile.py, feed/why.py). The
# worker writes profiles and scores; the owner's reactions come from the web.
# Test stories never enter a profile or a score (every read filters is_test).
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class FollowRow:
    name: str
    tier: int
    pillar: str | None
    floor: bool
    aliases: tuple[str, ...]
    sport: str | None
    sport_wide: bool
    kind: str | None = None


#: Every follow, plus (owner D3, db/042) a DERIVED tier-2 Sports follow for
#: the current team of each tier-1 person (v_entity_links_current): "his team"
#: moves with him when a move is confirmed. Test entities never appear.
FEED_FOLLOWS_SQL: Final = """
    SELECT e.name, f.tier, f.pillar, f.floor, e.aliases, e.sport, e.sport_wide, e.kind
      FROM follows f JOIN entities e ON e.id = f.entity_id
     WHERE NOT e.is_test
    UNION
    SELECT t.name, 2, 'sports', false, t.aliases, t.sport, t.sport_wide, t.kind
      FROM follows f
      JOIN entities p ON p.id = f.entity_id AND p.kind = 'person' AND NOT p.is_test
      JOIN v_entity_links_current l ON l.from_entity_id = p.id
      JOIN entities t ON t.id = l.to_entity_id AND NOT t.is_test
     WHERE f.tier = 1
     ORDER BY 2, 1, 3 NULLS FIRST
"""


def feed_follows(*, conn: psycopg.Connection | None = None) -> list[FollowRow]:
    with _brief_conn(conn) as c:
        rows = c.execute(FEED_FOLLOWS_SQL).fetchall()
    return [FollowRow(r[0], int(r[1]), r[2], r[3], tuple(r[4]), r[5], r[6], r[7]) for r in rows]


# ---------------------------------------------------------------- move proposals
# db/042. The summarizer's `moves` become proposals (feed/moves.py) only when
# both entities resolve; the owner decides on /settings/feed.

@dataclass(frozen=True)
class MoveEntity:
    id: int
    kind: str
    name: str
    aliases: tuple[str, ...]
    sport: str | None
    followed: bool


@dataclass(frozen=True)
class CurrentLink:
    from_id: int
    to_id: int
    kind: str


@dataclass(frozen=True)
class MoveContext:
    entities: tuple[MoveEntity, ...]
    links: tuple[CurrentLink, ...]
    #: People with an open proposal (at most one each, db/042).
    open_persons: frozenset[int]
    #: (person, kind, to) dismissed within DISMISS_QUIET_D days (owner D5).
    recent_dismissals: frozenset[tuple[int, str, int | None]]


def feed_move_context(quiet_days: int, *, conn: psycopg.Connection | None = None) -> MoveContext:
    """Real entities only: a test entity is never a move's person or target."""
    with _brief_conn(conn) as c:
        ents = c.execute("""
            SELECT e.id, e.kind, e.name, e.aliases, e.sport,
                   EXISTS (SELECT 1 FROM follows f WHERE f.entity_id = e.id)
              FROM entities e WHERE NOT e.is_test
        """).fetchall()
        links = c.execute("""
            SELECT l.from_entity_id, l.to_entity_id, l.kind FROM v_entity_links_current l
              JOIN entities e ON e.id = l.from_entity_id WHERE NOT e.is_test
        """).fetchall()
        opened = c.execute(
            "SELECT person_entity_id FROM entity_link_proposals WHERE decision IS NULL AND NOT is_test").fetchall()
        dismissed = c.execute("""
            SELECT person_entity_id, kind, to_entity_id FROM entity_link_proposals
             WHERE decision = 'dismissed' AND NOT is_test
               AND decided_at > now() - make_interval(days => %s)
        """, (quiet_days,)).fetchall()
    return MoveContext(
        tuple(MoveEntity(int(r[0]), r[1], r[2], tuple(r[3]), r[4], bool(r[5])) for r in ents),
        tuple(CurrentLink(int(r[0]), int(r[1]), r[2]) for r in links),
        frozenset(int(r[0]) for r in opened),
        frozenset((int(r[0]), r[1], int(r[2]) if r[2] is not None else None) for r in dismissed),
    )


@dataclass(frozen=True)
class ProposalIn:
    person_id: int
    kind: str
    link_kind: str
    from_id: int | None
    to_id: int | None
    story_id: int


def feed_insert_proposal(p: ProposalIn, *, conn: psycopg.Connection | None = None) -> int | None:
    """The new proposal's id, or None when the database refused it as a
    duplicate open proposal or a stale `from` (the world changed between the
    read and the write). Anything else raises."""
    with _brief_conn(conn) as c:
        try:
            with c.transaction():
                row = c.execute("""
                    INSERT INTO entity_link_proposals (person_entity_id, kind, link_kind, from_entity_id,
                                                       to_entity_id, story_id)
                    VALUES (%s, %s, %s, %s, %s, %s) RETURNING id
                """, (p.person_id, p.kind, p.link_kind, p.from_id, p.to_id, p.story_id)).fetchone()
        except psycopg.errors.UniqueViolation:
            return None
        except psycopg.errors.RaiseException as exc:
            if "is not the current" in str(exc):
                return None
            raise
    return int(row[0])


def feed_add_test_move(suffix: str, *, conn: psycopg.Connection | None = None) -> int:
    """scripts/feed_test_proposal.py: "Test Player <s>" plays_for "Test Team
    A <s>", and an open trade to "Test Team B <s>" (all is_test), for the
    owner's phone check of Confirm. The id of the proposal."""
    s = suffix.lower()
    with _brief_conn(conn) as c, c.transaction():
        ids = []
        for kind, name in (("person", f"Test Player {s}"), ("team", f"Test Team A {s}"), ("team", f"Test Team B {s}")):
            ids.append(int(c.execute(
                "INSERT INTO entities (kind, name, aliases, sport, is_test) VALUES (%s, %s, %s, 'nba', true) RETURNING id",
                (kind, name, [name.lower()])).fetchone()[0]))
        person, a, b = ids
        c.execute("""
            INSERT INTO entity_links (from_entity_id, to_entity_id, kind, valid_from, confirmed_by_owner)
            VALUES (%s, %s, 'plays_for', owner_today() - 1, true)
        """, (person, a))
        return int(c.execute("""
            INSERT INTO entity_link_proposals (person_entity_id, kind, link_kind, from_entity_id, to_entity_id, is_test)
            VALUES (%s, 'trade', 'plays_for', %s, %s, true) RETURNING id
        """, (person, a, b)).fetchone()[0])


def feed_seed_phrases(*, conn: psycopg.Connection | None = None) -> dict[str, dict[str, list[str]]]:
    """app_settings.seed_interests -> 'feed' (db/039): {pillar: {'love': [...],
    'not_interested': [...]}}. Empty when unset."""
    with _brief_conn(conn) as c:
        row = c.execute("SELECT seed_interests -> 'feed' FROM app_settings LIMIT 1").fetchone()
    feed = (row[0] if row else None) or {}
    return {p: {k: [str(x) for x in (v or {}).get(k, []) if str(x).strip()]
                for k in ("love", "not_interested")}
            for p, v in feed.items() if isinstance(v, dict)}


#: The mean story vector for a pillar: kept real stories first seen in the
#: window. Averaged in the database (pgvector's avg over vector), so seven
#: days of vectors never travel to the worker.
FEED_MEAN_SQL: Final = """
    SELECT extensions.avg(st.centroid::extensions.vector)::extensions.halfvec, count(*)
      FROM stories st
     WHERE NOT st.is_test AND st.filtered_reason IS NULL AND st.centroid IS NOT NULL
       AND %(pillar)s = ANY (st.pillars)
       AND st.first_seen_at > now() - make_interval(days => %(days)s)
"""


def feed_mean_vector(pillar: str, days: int, *,
                     conn: psycopg.Connection | None = None) -> tuple[tuple[float, ...] | None, int]:
    with _brief_conn(conn) as c:
        _binary_vectors(c)
        text, n = c.execute(FEED_MEAN_SQL, {"pillar": pillar, "days": days}, binary=True).fetchone()
    return _vec_parse(text), int(n)


@dataclass(frozen=True)
class RankStory:
    id: int
    pillars: tuple[str, ...]
    sport: str | None
    title: str
    entities: tuple[str, ...]
    topics: tuple[str, ...]
    source_slug: str | None
    #: stories.centroid as float32 (array 'f'; empty when NULL). The rebuild
    #: loads every kept story of the window: 1,105 centroids took 13.0 MB as
    #: tuples of Python floats (memory audit, 2026-10-13), about 1.7 MB as this.
    vec: Sequence[float]


def _rank_story(r: Sequence[Any]) -> RankStory:
    return RankStory(int(r[0]), tuple(r[1]), r[2], r[3], tuple(r[4] or ()), tuple(r[5] or ()), r[6],
                     _vec_array(r[7]) or array("f"))


_RANK_STORY_COLS = "st.id, st.pillars, st.sport, st.title, st.entities, st.topics, s.slug, st.centroid"


@dataclass(frozen=True)
class ReactionSignal:
    story: RankStory
    reaction: str | None
    opened: bool


#: Every real story with a reaction in this pillar, with its latest reaction
#: (v_feed_reaction_latest) and whether it was opened.
FEED_SIGNALS_SQL: Final = f"""
    SELECT {_RANK_STORY_COLS}, r.reaction, r.opened
      FROM v_feed_reaction_latest r
      JOIN stories st ON st.id = r.story_id
      LEFT JOIN content_items i ON i.id = st.lead_item_id
      LEFT JOIN sources s ON s.id = i.source_id
     WHERE r.pillar = %(pillar)s AND NOT r.is_test AND st.centroid IS NOT NULL
     ORDER BY st.id
"""


def feed_reaction_signals(pillar: str, *, conn: psycopg.Connection | None = None) -> list[ReactionSignal]:
    """Streamed row by row (no fetchall), vectors straight to float32."""
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute(FEED_SIGNALS_SQL, {"pillar": pillar}, binary=True)
        return [ReactionSignal(_rank_story(r[:8]), r[8], bool(r[9])) for r in cur]


#: Stories to score: kept, real, linkable, first seen in the window, with a
#: vector, and done with summarizing (summarized, or out of attempts), so
#: their entities and topics are final. `unscored` keeps only stories with no
#: score row at all (new stories between rebuilds).
FEED_TO_SCORE_SQL: Final = f"""
    SELECT {_RANK_STORY_COLS}
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE NOT st.is_test AND st.filtered_reason IS NULL AND st.centroid IS NOT NULL
       AND i.url IS NOT NULL
       AND st.first_seen_at > now() - make_interval(hours => %(hours)s)
       AND (st.summarized_at IS NOT NULL OR st.summary_attempts >= %(max_attempts)s)
       AND (NOT %(unscored)s
            OR NOT EXISTS (SELECT 1 FROM story_scores x WHERE x.story_id = st.id)
            -- A story that GAINED a pillar (an item from a new pillar joined):
            -- one of its scorable pillars has no native score yet, so its
            -- cross-in flag there is stale, or it is missing from that
            -- pillar altogether (owner, 2026-10-15; story 15462).
            OR EXISTS (SELECT 1 FROM unnest(st.pillars) AS p
                        WHERE p = ANY (%(pillars)s::text[])
                          AND NOT EXISTS (SELECT 1 FROM v_story_scores_latest sc
                                           WHERE sc.story_id = st.id AND sc.pillar = p
                                             AND NOT sc.cross_pillar)))
     ORDER BY st.id
"""


def feed_stories_to_score(hours: int, max_attempts: int, *, unscored: bool, pillars: Sequence[str] = (),
                          conn: psycopg.Connection | None = None) -> list[RankStory]:
    """Streamed row by row (no fetchall), vectors straight to float32.
    `unscored`: only stories with no score yet, or with a pillar among
    `pillars` (those with a profile) that has no native score: a story that
    gained a pillar since it was scored."""
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute(FEED_TO_SCORE_SQL, {"hours": hours, "max_attempts": max_attempts, "unscored": unscored,
                                        "pillars": list(pillars)}, binary=True)
        return [_rank_story(r) for r in cur]


@dataclass(frozen=True)
class ProfileRow:
    id: int
    pillar: str
    mean: tuple[float, ...]
    mean_n: int
    love: tuple[float, ...] | None
    ni: tuple[float, ...] | None
    topic_weights: dict[str, float]
    source_weights: dict[str, float]
    entity_weights: dict[str, float]
    love_count: int
    ni_count: int
    open_count: int
    neutral_count: int
    seed_weight_love: float
    seed_weight_ni: float
    built_at: datetime


def feed_insert_profile(p: Any, *, conn: psycopg.Connection | None = None) -> int:
    """`p` is a feed.rank.Profile. Returns the new interest_profiles id."""
    with _brief_conn(conn) as c:
        return int(c.execute(
            """
            INSERT INTO interest_profiles
                (pillar, mean_vec, love_vec, ni_vec, topic_weights, source_weights, entity_weights,
                 reaction_count, love_count, ni_count, open_count, neutral_count,
                 seed_weight_love, seed_weight_ni, mean_n)
            VALUES (%s, %s::extensions.halfvec, %s::extensions.halfvec, %s::extensions.halfvec,
                    %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (p.pillar, _vec_text(p.mean), _vec_text(p.love) if p.love is not None else None,
             _vec_text(p.ni) if p.ni is not None else None, Jsonb(dict(p.topic_weights)),
             Jsonb(dict(p.source_weights)), Jsonb(dict(p.entity_weights)), p.reaction_count,
             p.love_count, p.ni_count, p.open_count, p.neutral_count, p.seed_weight_love,
             p.seed_weight_ni, p.mean_n),
        ).fetchone()[0])


def feed_latest_profiles(*, conn: psycopg.Connection | None = None) -> dict[str, ProfileRow]:
    with _brief_conn(conn) as c:
        _binary_vectors(c)
        rows = c.execute("""
            SELECT DISTINCT ON (pillar)
                   id, pillar, mean_vec, mean_n, love_vec, ni_vec, topic_weights,
                   source_weights, entity_weights, love_count, ni_count, open_count, neutral_count,
                   seed_weight_love, seed_weight_ni, built_at
              FROM interest_profiles
             ORDER BY pillar, built_at DESC, id DESC
        """, binary=True).fetchall()
    return {r[1]: ProfileRow(int(r[0]), r[1], _vec_parse(r[2]) or (), int(r[3]), _vec_parse(r[4]),
                             _vec_parse(r[5]), dict(r[6]), dict(r[7]), dict(r[8]), r[9], r[10], r[11],
                             r[12], float(r[13]), float(r[14]), r[15])
            for r in rows}


def feed_profile_built_today(*, conn: psycopg.Connection | None = None) -> bool:
    """Any profile built since the owner's local midnight (database clock)."""
    with _brief_conn(conn) as c:
        return bool(c.execute(
            f"SELECT EXISTS (SELECT 1 FROM interest_profiles WHERE built_at >= {_LOCAL_DAY_START})"
        ).fetchone()[0])


def feed_insert_scores(scores: Sequence[Any], profile_ids: Mapping[str, int], *,
                       conn: psycopg.Connection | None = None) -> int:
    """`scores` are feed.rank.Score; each row names the profile of its pillar.
    One transaction: a rescore lands whole or not at all."""
    if not scores:
        return 0
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO story_scores (story_id, pillar, score, components, follow_tier, floor,
                                      cross_pillar, profile_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            [(s.story_id, s.pillar, s.score, Jsonb(dict(s.components)), s.follow_tier, s.floor,
              s.cross_pillar, profile_ids.get(s.pillar)) for s in scores],
        )
    return len(scores)


@dataclass(frozen=True)
class ForYouRow:
    id: int
    pos: int
    rank: float
    floored: bool
    cross_pillar: bool
    title: str
    source_name: str
    summary: str | None
    why_it_matters: str | None


#: What Home, News, Sports, Tech and the Screening Room open on, as the web asks
#: for it (apps/web lib/feed/data.ts, lib/screening/recs.ts). keep_warm reads
#: them, and every provider Wags reads, so the owner never waits on the disk.
#: Each answers one number: nothing is carried out of the database.
WARM_READS: Final[tuple[tuple[str, str], ...]] = (
    ("home", "SELECT sum(octet_length(x::text)) FROM feed_for_you('home', 31, 0, NULL, NULL, 2) x"),
    ("sports", "SELECT sum(octet_length(x::text)) FROM feed_for_you('sports', 31, 0) x"),
    ("tech", "SELECT sum(octet_length(x::text)) FROM feed_for_you('tech', 31, 0) x"),
    ("screening", "SELECT sum(octet_length(x::text)) FROM screening_for_you(12) x"),
)
WARM_TIMEOUT_S: Final = 30
_PROVIDER_FN = re.compile(r"^(?:public\.)?ctx_[a-z0-9_]+\(\)$")


def warm_reads(*, conn: psycopg.Connection | None = None) -> list[tuple[str, str]]:
    """(name, SQL) of every read keep_warm makes: WARM_READS, then each enabled
    context provider (db/029's registry)."""
    with _brief_conn(conn) as c:
        rows = c.execute("SELECT key, fn::text FROM context_providers WHERE enabled ORDER BY sort, key").fetchall()
    return [*WARM_READS, *((k, f"SELECT octet_length({fn}::text)") for k, fn in rows if _PROVIDER_FN.match(fn))]


def warm_read(sql: str, *, conn: psycopg.Connection | None = None) -> None:
    """One of warm_reads(), for its effect on the database's memory only."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(f"SET LOCAL statement_timeout = '{WARM_TIMEOUT_S}s'")
        c.execute(sql).fetchone()


def feed_for_you(pillar: str, limit: int, offset: int = 0, *,
                 conn: psycopg.Connection | None = None) -> list[ForYouRow]:
    """db/039 feed_for_you(): the For you order, as the owner sees it."""
    with _brief_conn(conn) as c:
        rows = c.execute(
            """
            SELECT id, pos, rank, coalesce(floored, false), cross_pillar, title, source_name,
                   summary, why_it_matters
              FROM feed_for_you(%s, %s, %s)
            """, (pillar, limit, offset)).fetchall()
    return [ForYouRow(int(r[0]), int(r[1]), float(r[2]), r[3], r[4], r[5], r[6], r[7], r[8]) for r in rows]


@dataclass(frozen=True)
class WhyJob:
    story_id: int
    title: str
    summary: str | None
    source_name: str


#: Home's and Tech's top `top` stories in For you that were never asked "why
#: it matters" (Tech since db/045: the why-it-matters engine is shared). In
#: rank order across the two (owner, 2026-10-14): position 1 of each, then
#: position 2, Home before Tech at a tie, so page one is asked first. It was
#: Home's whole list, then Tech's. Repo stories are asked by their own job
#: (db/049; FEED_REPO_WHY_QUEUE_SQL, feed/why.py repo_why_job).
FEED_WHY_QUEUE_SQL: Final = """
    SELECT x.id, x.title, x.summary, x.source_name
      FROM (SELECT f.id, f.title, f.summary, f.source_name, 0 AS feed, f.pos
              FROM feed_for_you('home', %(top)s, 0) f
            UNION ALL
            SELECT f.id, f.title, f.summary, f.source_name, 1 AS feed, f.pos
              FROM feed_for_you('tech', %(top)s, 0) f) x
      JOIN stories st ON st.id = x.id
     WHERE st.why_generated_at IS NULL AND st.category IS DISTINCT FROM 'repos'
     ORDER BY x.pos, x.feed
"""


def feed_why_queue(top: int, *, conn: psycopg.Connection | None = None) -> list[WhyJob]:
    with _brief_conn(conn) as c:
        rows = c.execute(FEED_WHY_QUEUE_SQL, {"top": top}).fetchall()
    return [WhyJob(int(r[0]), r[1], r[2], r[3]) for r in rows]


def feed_why_jobs(story_ids: Sequence[int], *, conn: psycopg.Connection | None = None) -> list[WhyJob]:
    """Named real stories as why-jobs (scripts/feed_profile.py --why --again)."""
    with _brief_conn(conn) as c:
        rows = c.execute("""
            SELECT v.id, v.title, v.summary, v.source_name FROM v_feed_stories v
             WHERE v.id = ANY(%s) ORDER BY v.id
        """, (list(story_ids),)).fetchall()
    return [WhyJob(int(r[0]), r[1], r[2], r[3]) for r in rows]


def feed_why_lines(story_ids: Sequence[int], *, conn: psycopg.Connection | None = None) -> dict[int, str | None]:
    """The stored why-it-matters line of each real story (None: none yet):
    the 'before' of a by-hand regeneration (record_regeneration)."""
    with _brief_conn(conn) as c:
        return {int(r[0]): r[1] for r in c.execute(
            "SELECT id, why_it_matters FROM stories WHERE id = ANY(%s) AND NOT is_test", (list(story_ids),))}


def feed_reset_why(story_ids: Sequence[int], *, conn: psycopg.Connection | None = None) -> int:
    """Forget that named stories were asked, so they can be asked again (by
    hand only: the owner's re-check after a context change). Returns rows."""
    with _brief_conn(conn) as c, c.transaction():
        return c.execute("""
            UPDATE stories SET why_it_matters = NULL, why_generated_at = NULL, why_ai_usage_id = NULL
             WHERE id = ANY(%s) AND NOT is_test
        """, (list(story_ids),)).rowcount


def ai_calls_today(purpose: str, *, conn: psycopg.Connection | None = None) -> int:
    """ai_usage rows for `purpose` since the owner's local midnight."""
    with _brief_conn(conn) as c:
        return int(c.execute(
            f"SELECT count(*) FROM ai_usage WHERE purpose = %s AND created_at >= {_LOCAL_DAY_START}",
            (purpose,)).fetchone()[0])


def ctx_ventures(*, conn: psycopg.Connection | None = None) -> dict[str, Any]:
    """db/029 ctx_ventures(): the same venture context Wags and the brief read."""
    with _brief_conn(conn) as c:
        return c.execute("SELECT ctx_ventures()").fetchone()[0] or {}


def feed_save_why(answers: Mapping[int, str | None], ai_usage_id: int | None, *,
                  conn: psycopg.Connection | None = None) -> int:
    """Record that each story was asked (why_generated_at), with its line or
    NULL. A story already asked is left as it is. Returns rows written."""
    if not answers:
        return 0
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        written = 0
        for story_id, line in answers.items():
            cur.execute(
                """
                UPDATE stories SET why_it_matters = %s, why_generated_at = now(), why_ai_usage_id = %s
                 WHERE id = %s AND why_generated_at IS NULL
                """, (line, ai_usage_id, story_id))
            written += cur.rowcount
    return written


# ---------------------------------------------------------------------------
# GitHub repos in Tech Hub (db/049; feed/repos.py). `repos` is an app table
# the worker updates; repo_star_snapshots and repo_surfacings are append-only
# and their days are the database's (owner_today()). The 8-a-day cap and the
# resurface rule are repo_surfacings' trigger: repo_surface() asks the rule
# first and, if the trigger still refuses, rolls the whole pick back.
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class RepoIn:
    full_name: str
    html_url: str
    description: str | None
    language: str | None
    topics: tuple[str, ...]
    license: str | None
    archived: bool
    fork: bool
    gh_created_at: datetime | None
    pushed_at: datetime | None
    stars: int


def owner_today(*, conn: psycopg.Connection | None = None) -> date:
    with _brief_conn(conn) as c:
        return c.execute("SELECT public.owner_today()").fetchone()[0]


#: This job's own success today, in the owner's timezone (a JobSkipped
#: counts: it means the run already happened).
JOB_OK_TODAY_SQL: Final = f"""
    SELECT coalesce((SELECT last_ok_at >= {_LOCAL_DAY_START} FROM job_health WHERE job = %s), false)
"""


def job_ok_today(job: str, *, conn: psycopg.Connection | None = None) -> bool:
    with _brief_conn(conn) as c:
        return bool(c.execute(JOB_OK_TODAY_SQL, (job,)).fetchone()[0])


def repos_upsert(rows: Sequence[RepoIn], *, conn: psycopg.Connection | None = None) -> dict[str, int]:
    """Insert or refresh each repo (real rows only) by lower(full_name).
    Returns {lower(full_name): id}."""
    out: dict[str, int] = {}
    if not rows:
        return out
    with _brief_conn(conn) as c, c.transaction():
        for r in rows:
            rid = c.execute(
                """
                INSERT INTO repos (full_name, html_url, description, language, topics, license, archived, fork,
                                   gh_created_at, pushed_at, stars, last_checked_at)
                VALUES (%(full_name)s, %(html_url)s, left(%(description)s, 1000), left(%(language)s, 60),
                        %(topics)s, left(%(license)s, 100), %(archived)s, %(fork)s, %(created)s, %(pushed)s,
                        %(stars)s, now())
                ON CONFLICT (lower(full_name)) DO UPDATE SET
                    html_url = EXCLUDED.html_url, description = coalesce(EXCLUDED.description, repos.description),
                    language = coalesce(EXCLUDED.language, repos.language), topics = EXCLUDED.topics,
                    license = EXCLUDED.license, archived = EXCLUDED.archived, fork = EXCLUDED.fork,
                    gh_created_at = coalesce(EXCLUDED.gh_created_at, repos.gh_created_at),
                    pushed_at = coalesce(EXCLUDED.pushed_at, repos.pushed_at), stars = EXCLUDED.stars,
                    last_checked_at = now()
                 WHERE NOT repos.is_test
                RETURNING id
                """,
                {"full_name": r.full_name, "html_url": r.html_url, "description": r.description,
                 "language": r.language, "topics": list(r.topics)[:30], "license": r.license,
                 "archived": r.archived, "fork": r.fork, "created": r.gh_created_at, "pushed": r.pushed_at,
                 "stars": r.stars},
            ).fetchone()
            if rid is None:
                raise LedgerError(f"repo {r.full_name!r} collides with a test repo")
            out[r.full_name.lower()] = int(rid[0])
    return out


def repo_snapshot(pairs: Sequence[tuple[int, int]], *, conn: psycopg.Connection | None = None) -> int:
    """Today's star count per repo (repo id, stars); the day is the
    database's. A repo already snapshotted today is left as it is. Returns
    rows written."""
    written = 0
    if not pairs:
        return written
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        for rid, stars in pairs:
            cur.execute("INSERT INTO repo_star_snapshots (repo_id, stars) VALUES (%s, %s) "
                        "ON CONFLICT (repo_id, snapped_on) DO NOTHING", (rid, max(int(stars), 0)))
            written += cur.rowcount
    return written


#: Real repos to keep snapshotting though they were not candidates today:
#: first seen in the last `days`, or surfaced in the last 60 days (their
#: stars_7d decides whether they may surface again). Oldest checked first.
REPOS_TO_TRACK_SQL: Final = """
    SELECT r.id, r.full_name FROM repos r
     WHERE NOT r.is_test AND NOT (r.id = ANY (%(exclude)s))
       AND (r.first_seen_at > now() - make_interval(days => %(days)s)
            OR EXISTS (SELECT 1 FROM repo_surfacings s
                        WHERE s.repo_id = r.id AND s.surfaced_on > owner_today() - 60))
       AND NOT EXISTS (SELECT 1 FROM repo_star_snapshots x WHERE x.repo_id = r.id AND x.snapped_on = owner_today())
     ORDER BY r.last_checked_at, r.id
     LIMIT %(limit)s
"""


def repos_to_track(days: int, limit: int, *, exclude: Sequence[int] = (),
                   conn: psycopg.Connection | None = None) -> list[tuple[int, str]]:
    with _brief_conn(conn) as c:
        return [(int(r[0]), r[1]) for r in c.execute(
            REPOS_TO_TRACK_SQL, {"days": days, "limit": limit, "exclude": list(exclude)}).fetchall()]


#: stars_7d MEASURED: today's snapshot minus the one exactly 7 days ago. A
#: repo without both has no row (its stars_7d is an estimate, feed/repos.py).
REPO_STARS_7D_SQL: Final = """
    SELECT t.repo_id, t.stars - w.stars
      FROM repo_star_snapshots t
      JOIN repo_star_snapshots w ON w.repo_id = t.repo_id AND w.snapped_on = t.snapped_on - 7
     WHERE t.repo_id = ANY (%(ids)s) AND t.snapped_on = owner_today()
"""


def repo_stars_7d_measured(repo_ids: Sequence[int], *, conn: psycopg.Connection | None = None) -> dict[int, int]:
    if not repo_ids:
        return {}
    with _brief_conn(conn) as c:
        return {int(r[0]): int(r[1]) for r in c.execute(REPO_STARS_7D_SQL, {"ids": list(repo_ids)}).fetchall()}


def repos_surfaced_today(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute("SELECT count(*) FROM repo_surfacings "
                             "WHERE surfaced_on = owner_today() AND NOT is_test").fetchone()[0])


def repo_may_surface(repo_id: int, stars_7d: int | None, *, conn: psycopg.Connection | None = None) -> bool:
    """db/049 repo_may_surface for today: the resurface rule, asked first."""
    with _brief_conn(conn) as c:
        return bool(c.execute("SELECT repo_may_surface(%s, %s, owner_today())", (repo_id, stars_7d)).fetchone()[0])


@dataclass(frozen=True)
class RepoSurfaceIn:
    full_name: str
    html_url: str
    teaser: str | None
    #: snake_case GitHub topics: the story's topics, which train the profile.
    topics: tuple[str, ...]
    vec: Sequence[float]
    day: date
    stars: int
    stars_7d: int | None
    stars_7d_source: str | None


def repo_surface(source: FeedSource, repo_id: int, s: RepoSurfaceIn, *,
                 conn: psycopg.Connection | None = None) -> int | None:
    """One repo becomes a tech story in category repos: the story, its one
    item (published the day it surfaced, precision 'date'), the surfacing
    row and the repo's latest values, in ONE transaction. Returns the story
    id, or None when the database refused (the cap of 8, the resurface
    rule) and nothing was written. A repo URL another item already holds
    (a Hacker News link to it) gets a #surfaced-<day> fragment."""
    vec = _vec_text(s.vec)
    published = datetime(s.day.year, s.day.month, s.day.day, tzinfo=timezone.utc)
    try:
        with _brief_conn(conn) as c, c.transaction():
            story_id = c.execute(
                """
                INSERT INTO stories (pillars, title, centroid, category, topics, is_test)
                VALUES (ARRAY['tech'], %s, %s::extensions.halfvec, 'repos', %s, %s)
                RETURNING id
                """, (s.full_name, vec, list(s.topics), source.is_test)).fetchone()[0]
            taken = c.execute("SELECT EXISTS (SELECT 1 FROM content_items WHERE url = %s)", (s.html_url,)).fetchone()[0]
            url = f"{s.html_url}#surfaced-{s.day.isoformat()}" if taken else s.html_url
            item_id = c.execute(
                """
                INSERT INTO content_items (source_id, external_id, url, title, teaser, published_at, fetched_at,
                                           story_id, embedding, title_embedding, is_test, published_precision)
                VALUES (%s, %s, %s, %s, left(%s, 500), LEAST(%s, now()), now(), %s, %s::extensions.halfvec,
                        %s::extensions.halfvec, %s, 'date')
                RETURNING id
                """, (source.id, f"{s.full_name.lower()}@{s.day.isoformat()}", url, s.full_name, s.teaser,
                      published, story_id, vec, vec, source.is_test)).fetchone()[0]
            c.execute("UPDATE stories SET lead_item_id = %s WHERE id = %s", (item_id, story_id))
            c.execute(
                """
                INSERT INTO repo_surfacings (repo_id, story_id, stars, stars_7d, stars_7d_source, is_test)
                VALUES (%s, %s, %s, %s, %s, %s)
                """, (repo_id, story_id, s.stars, s.stars_7d, s.stars_7d_source if s.stars_7d is not None else None,
                      source.is_test))
            c.execute("UPDATE repos SET story_id = %s, stars_7d = %s, stars_7d_source = %s WHERE id = %s",
                      (story_id, s.stars_7d, s.stars_7d_source if s.stars_7d is not None else None, repo_id))
    except psycopg.errors.RaiseException as exc:
        if "repo_surfacings:" in str(exc):
            return None
        raise
    return int(story_id)


#: Repo stories waiting for their why-it-matters line (feed/why.py
#: repo_why_job): real, kept, never asked, and summarized (or out of
#: summary attempts, or an hour old, so a stuck summary never holds it).
FEED_REPO_WHY_QUEUE_SQL: Final = """
    SELECT st.id, st.title, st.summary, s.name, r.description, r.topics
      FROM stories st
      JOIN repo_surfacings rs ON rs.story_id = st.id AND NOT rs.is_test
      JOIN repos r ON r.id = rs.repo_id
      JOIN content_items i ON i.id = st.lead_item_id
      JOIN sources s ON s.id = i.source_id
     WHERE st.category = 'repos' AND NOT st.is_test AND st.filtered_reason IS NULL
       AND st.why_generated_at IS NULL
       AND (st.summary IS NOT NULL OR st.summary_attempts >= %(max_attempts)s
            OR st.first_seen_at < now() - interval '1 hour')
     ORDER BY st.first_seen_at, st.id
     LIMIT %(limit)s
"""


@dataclass(frozen=True)
class RepoWhyJob:
    story_id: int
    full_name: str
    summary: str | None
    source_name: str
    description: str | None
    topics: tuple[str, ...]


def feed_repo_why_queue(limit: int, max_attempts: int, *,
                        conn: psycopg.Connection | None = None) -> list[RepoWhyJob]:
    with _brief_conn(conn) as c:
        rows = c.execute(FEED_REPO_WHY_QUEUE_SQL, {"limit": limit, "max_attempts": max_attempts}).fetchall()
    return [RepoWhyJob(int(r[0]), r[1], r[2], r[3], r[4], tuple(r[5] or ())) for r in rows]


def feed_reset_repo_why(story_ids: Sequence[int], *, conn: psycopg.Connection | None = None) -> int:
    """By hand only (feed/why.py repo_ask_again): forget that these real repo
    stories were asked, on the story and its repo, so they are asked again.
    Returns stories reset."""
    with _brief_conn(conn) as c, c.transaction():
        n = c.execute("""
            UPDATE stories SET why_it_matters = NULL, why_generated_at = NULL, why_ai_usage_id = NULL
             WHERE id = ANY(%s) AND NOT is_test AND category = 'repos'
        """, (list(story_ids),)).rowcount
        c.execute("UPDATE repos SET why_it_matters = NULL WHERE story_id = ANY(%s) AND NOT is_test",
                  (list(story_ids),))
    return n


def feed_save_repo_why(answers: Mapping[int, str], ai_usage_id: int | None, *,
                       conn: psycopg.Connection | None = None) -> int:
    """A repo story's line (never NULL: "General interest." when there is no
    concrete use), on the story and on its repo. Returns stories written."""
    if not answers:
        return 0
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        written = 0
        for story_id, line in answers.items():
            cur.execute(
                """
                UPDATE stories SET why_it_matters = %s, why_generated_at = now(), why_ai_usage_id = %s
                 WHERE id = %s AND why_generated_at IS NULL
                """, (line, ai_usage_id, story_id))
            if cur.rowcount:
                written += 1
                cur.execute("UPDATE repos SET why_it_matters = %s WHERE story_id = %s", (line, story_id))
    return written


# ---------------------------------------------------------------------------
# The Screening Room (db/051; screening/). `titles` is an app table both the
# web (owner session) and the worker write; `title_trailers` is the worker's;
# watch_status is append-only and the web's (the worker only reads it).
# ---------------------------------------------------------------------------

def titles_upsert(t: Any, *, conn: psycopg.Connection | None = None) -> int:
    """One REAL title (screening/tmdb.py TitleIn) by tmdb_id + kind: inserted,
    or refreshed in place (every TMDB field, providers_refreshed_at,
    refreshed_at). Returns its id."""
    tonight = sorted(set(getattr(t, "tonight", ()) or ()))
    keywords = list(getattr(t, "keywords", ()) or ())[:30]
    vote_average = getattr(t, "vote_average", None)
    vote_count = getattr(t, "vote_count", None)
    popularity = getattr(t, "popularity", None)
    language = getattr(t, "original_language", None)
    with _brief_conn(conn) as c, c.transaction():
        row = c.execute(
            """
            INSERT INTO titles (tmdb_id, kind, name, release_date, poster_path, overview, genres, providers,
                                providers_refreshed_at, trailer_key, next_episode_date, status, refreshed_at,
                                keywords, vote_average, vote_count, popularity, original_language,
                                last_episode_date, tonight)
            VALUES (%(tmdb_id)s, %(kind)s, %(name)s, %(release)s, %(poster)s, %(overview)s, %(genres)s, %(providers)s,
                    now(), %(trailer)s, %(next)s, %(status)s, now(), %(keywords)s, %(vote_average)s, %(vote_count)s,
                    %(popularity)s, %(language)s, %(last)s, %(tonight)s)
            ON CONFLICT (tmdb_id, kind) DO UPDATE SET
                name = EXCLUDED.name, release_date = EXCLUDED.release_date, poster_path = EXCLUDED.poster_path,
                overview = EXCLUDED.overview, genres = EXCLUDED.genres, providers = EXCLUDED.providers,
                providers_refreshed_at = now(), trailer_key = coalesce(EXCLUDED.trailer_key, titles.trailer_key),
                next_episode_date = EXCLUDED.next_episode_date, status = EXCLUDED.status, refreshed_at = now(),
                keywords = EXCLUDED.keywords, vote_average = EXCLUDED.vote_average,
                vote_count = EXCLUDED.vote_count, popularity = EXCLUDED.popularity,
                original_language = EXCLUDED.original_language, last_episode_date = EXCLUDED.last_episode_date,
                tonight = EXCLUDED.tonight
             WHERE NOT titles.is_test
            RETURNING id
            """,
            {"tmdb_id": t.tmdb_id, "kind": t.kind, "name": t.name, "release": t.release_date,
             "poster": t.poster_path if t.poster_path and re.fullmatch(r"/[A-Za-z0-9_.-]+", t.poster_path) else None,
             "overview": t.overview, "genres": list(t.genres), "providers": Jsonb(t.providers),
             "trailer": t.trailer_key if t.trailer_key and re.fullmatch(r"[A-Za-z0-9_-]{6,20}", t.trailer_key) else None,
             "next": t.next_episode_date if t.kind == "tv" else None, "status": t.status,
             "keywords": keywords,
             "vote_average": min(10.0, max(0.0, float(vote_average))) if vote_average is not None else None,
             "vote_count": max(0, int(vote_count)) if vote_count is not None else None,
             "popularity": max(0.0, float(popularity)) if popularity is not None else None,
             "language": language[:8] if language else None,
             "last": getattr(t, "last_episode_date", None) if t.kind == "tv" else None, "tonight": tonight},
        ).fetchone()
    if row is None:
        raise LedgerError(f"title {t.kind}/{t.tmdb_id} collides with a test title")
    return int(row[0])


@dataclass(frozen=True)
class TrailerItem:
    item_id: int
    title: str
    published_at: datetime


#: Real, kept screening stories whose lead item has no title_trailers row yet
#: (newest first): the trailers the match job still has to look up.
SCREENING_UNMATCHED_SQL: Final = """
    SELECT i.id, i.title, i.published_at
      FROM stories st
      JOIN content_items i ON i.id = st.lead_item_id
     WHERE 'screening' = ANY (st.pillars) AND NOT st.is_test AND st.filtered_reason IS NULL
       AND NOT EXISTS (SELECT 1 FROM title_trailers tt WHERE tt.item_id = i.id)
     ORDER BY i.fetched_at DESC, i.id DESC
     LIMIT %(limit)s
"""


def screening_unmatched(limit: int, *, conn: psycopg.Connection | None = None) -> list[TrailerItem]:
    with _brief_conn(conn) as c:
        return [TrailerItem(int(r[0]), r[1], r[2])
                for r in c.execute(SCREENING_UNMATCHED_SQL, {"limit": limit}).fetchall()]


def title_trailer_record(item_id: int, title_id: int | None, query: str, *,
                         conn: psycopg.Connection | None = None) -> bool:
    """A trailer's match (or `unmatched`), once. Returns whether it was new."""
    with _brief_conn(conn) as c:
        return c.execute(
            "INSERT INTO title_trailers (item_id, title_id, status, query) VALUES (%s, %s, %s, left(%s, 300)) "
            "ON CONFLICT (item_id) DO NOTHING",
            (item_id, title_id, "matched" if title_id is not None else "unmatched", query)).rowcount == 1


@dataclass(frozen=True)
class ShelfTitle:
    id: int
    tmdb_id: int
    kind: str
    status: str
    #: titles.providers before this refresh, or None when TMDB was never read
    #: for it: what an arrival (db/053) is measured against. Not titles.tonight,
    #: which is empty on every title shelved before db/053 until its refresh.
    providers: Mapping[str, Any] | None = None


def screening_shelf_titles(*, conn: psycopg.Connection | None = None) -> list[ShelfTitle]:
    """Every REAL title on a shelf (its latest move), for the daily refresh."""
    with _brief_conn(conn) as c:
        return [ShelfTitle(int(r[0]), int(r[1]), r[2], r[3], r[4] if r[5] is not None else None) for r in c.execute(
            """
            SELECT t.id, t.tmdb_id, t.kind, c.status, t.providers, t.providers_refreshed_at
              FROM v_watch_current c JOIN titles t ON t.id = c.title_id
             WHERE NOT t.is_test ORDER BY c.status, t.id
            """).fetchall()]


def screening_known_youtube_keys(keys: Sequence[str], *, conn: psycopg.Connection | None = None) -> set[str]:
    """Which of these YouTube keys a real item already has (either trailer
    source): the TMDB path skips them before embedding anything."""
    keys = [k for k in dict.fromkeys(keys) if k]
    if not keys:
        return set()
    with _brief_conn(conn) as c:
        return {r[0] for r in c.execute(
            "SELECT youtube_key FROM content_items WHERE youtube_key = ANY (%s) AND NOT is_test", (keys,)).fetchall()}


# ---------------------------------------------------------------------------
# Screening recommendations (db/053; screening/recs.py, screening/rec_jobs.py).
# The worker writes the titles' inputs and embeddings, the pool, the scores,
# the runs, the seen-it pass, arrivals and release pushes; the owner writes
# title_reactions (the web). Every read here is of REAL rows only.
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class TitleRecord:
    """One title in the owner's record (v_title_state), with its TMDB key."""
    title_id: int
    tmdb_id: int
    kind: str
    name: str
    reaction: str | None
    reacted_at: datetime | None
    seen: bool
    seen_pass: str | None
    seed: bool
    seed_group: str | None
    shelf: str | None
    finished: bool
    trailer_reaction: str | None
    embedded: bool


#: Every real title with a record. tests_live runs this text.
SCREENING_RECORD_SQL: Final = """
    SELECT s.title_id, t.tmdb_id, t.kind, t.name, s.reaction, s.reacted_at, s.seen, s.seen_pass, s.seed,
           s.seed_group, s.shelf, s.finished, s.trailer_reaction, t.embedding IS NOT NULL
      FROM v_title_state s JOIN titles t ON t.id = s.title_id
     WHERE NOT s.is_test
     ORDER BY s.title_id
"""


def screening_records(*, conn: psycopg.Connection | None = None) -> list[TitleRecord]:
    with _brief_conn(conn) as c:
        return [TitleRecord(int(r[0]), int(r[1]), r[2], r[3], r[4], r[5], bool(r[6]), r[7], bool(r[8]), r[9],
                            r[10], bool(r[11]), r[12], bool(r[13]))
                for r in c.execute(SCREENING_RECORD_SQL).fetchall()]


def screening_note_phrases(*, conn: psycopg.Connection | None = None) -> list[str]:
    """The owner's taste notes (db/053: seed_interests.feed.screening.love)."""
    return feed_seed_phrases(conn=conn).get("screening", {}).get("love", [])


@dataclass(frozen=True)
class TitleRef:
    id: int
    tmdb_id: int
    kind: str
    embedded: bool
    is_test: bool


def screening_titles_by_key(keys: Sequence[tuple[int, str]], *,
                            conn: psycopg.Connection | None = None) -> dict[tuple[int, str], TitleRef]:
    """Titles already in the database for these (tmdb_id, kind) keys."""
    if not keys:
        return {}
    with _brief_conn(conn) as c:
        rows = c.execute(
            """
            SELECT t.id, t.tmdb_id, t.kind, t.embedding IS NOT NULL, t.is_test
              FROM titles t JOIN unnest(%s::int[], %s::text[]) AS k(tmdb_id, kind)
                ON t.tmdb_id = k.tmdb_id AND t.kind = k.kind
            """, ([k[0] for k in keys], [k[1] for k in keys])).fetchall()
    return {(int(r[1]), r[2]): TitleRef(int(r[0]), int(r[1]), r[2], bool(r[3]), bool(r[4])) for r in rows}


def titles_set_embedding(title_id: int, vector: Sequence[float], *, conn: psycopg.Connection | None = None) -> None:
    """A real title's embedding, once: a re-embed would quietly move every
    score computed against the old vector."""
    with _brief_conn(conn) as c:
        c.execute(
            "UPDATE titles SET embedding = %s::extensions.halfvec, embedded_at = now() "
            "WHERE id = %s AND embedding IS NULL AND NOT is_test",
            (_vec_text(vector), title_id))


def screening_title_vectors(ids: Sequence[int], *,
                            conn: psycopg.Connection | None = None) -> "dict[int, array[float]]":
    """id -> embedding (float32), read one row at a time."""
    out: dict[int, array[float]] = {}
    if not ids:
        return out
    with _brief_conn(conn) as c, c.cursor() as cur:
        _binary_vectors(c, cur)
        cur.execute("SELECT id, embedding FROM titles WHERE id = ANY (%s) AND embedding IS NOT NULL",
                    (list(ids),), binary=True)
        for tid, vec in cur:
            out[int(tid)] = _vec_array(vec)
    return out


def screening_candidates_upsert(rows: Sequence[tuple[int, Sequence[str], Sequence[int]]], *,
                                conn: psycopg.Connection | None = None) -> int:
    """(title_id, lanes, via_title_ids) per candidate of a full run: last
    seen now, with this run's lanes and via (the pool is what the latest runs
    found). One transaction."""
    if not rows:
        return 0
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO screening_candidates (title_id, lanes, via_title_ids)
            VALUES (%s, %s, %s)
            ON CONFLICT (title_id) DO UPDATE SET lanes = EXCLUDED.lanes, via_title_ids = EXCLUDED.via_title_ids,
                                                 last_seen_at = now()
            """, [(tid, sorted(set(lanes)), sorted(set(via))[:60]) for tid, lanes, via in rows])
    return len(rows)


@dataclass(frozen=True)
class PoolTitle:
    id: int
    kind: str
    name: str
    vote_average: float | None
    vote_count: int | None
    tonight: tuple[str, ...]
    release_date: date | None
    last_episode_date: date | None
    trending: bool


#: The pool a re-rank scores: real, embedded candidates a full run saw in the
#: last 3 days (screening_for_you's window). tests_live runs this text.
SCREENING_POOL_SQL: Final = """
    SELECT t.id, t.kind, t.name, t.vote_average, t.vote_count, t.tonight, t.release_date, t.last_episode_date,
           'trending' = ANY (c.lanes)
      FROM screening_candidates c JOIN titles t ON t.id = c.title_id
     WHERE NOT t.is_test AND t.embedding IS NOT NULL AND c.last_seen_at > now() - interval '3 days'
     ORDER BY t.id
"""


def screening_pool(*, conn: psycopg.Connection | None = None) -> list[PoolTitle]:
    with _brief_conn(conn) as c:
        return [PoolTitle(int(r[0]), r[1], r[2], float(r[3]) if r[3] is not None else None,
                          int(r[4]) if r[4] is not None else None, tuple(r[5] or ()), r[6], r[7], bool(r[8]))
                for r in c.execute(SCREENING_POOL_SQL).fetchall()]


#: Embedded real titles outside the pool that still want a score: shelved,
#: or matched to a trailer (Trailers For you ranks by it).
SCREENING_EXTRA_SQL: Final = """
    SELECT t.id, t.kind, t.name, t.vote_average, t.vote_count, t.tonight, t.release_date, t.last_episode_date, false
      FROM titles t
     WHERE NOT t.is_test AND t.embedding IS NOT NULL
       AND (EXISTS (SELECT 1 FROM title_trailers tt WHERE tt.title_id = t.id AND tt.status = 'matched')
            OR EXISTS (SELECT 1 FROM watch_status w WHERE w.title_id = t.id))
     ORDER BY t.id
"""


def screening_extra_titles(*, conn: psycopg.Connection | None = None) -> list[PoolTitle]:
    with _brief_conn(conn) as c:
        return [PoolTitle(int(r[0]), r[1], r[2], float(r[3]) if r[3] is not None else None,
                          int(r[4]) if r[4] is not None else None, tuple(r[5] or ()), r[6], r[7], bool(r[8]))
                for r in c.execute(SCREENING_EXTRA_SQL).fetchall()]


def screening_unembedded(limit: int, *, conn: psycopg.Connection | None = None) -> list[TitleRef]:
    """Real titles the recommendations need a vector for and lack: seeds,
    titles with a reaction, shelved titles, titles matched to a trailer.
    Oldest first."""
    with _brief_conn(conn) as c:
        return [TitleRef(int(r[0]), int(r[1]), r[2], False, False) for r in c.execute(
            """
            SELECT t.id, t.tmdb_id, t.kind FROM titles t
             WHERE NOT t.is_test AND t.embedding IS NULL
               AND (EXISTS (SELECT 1 FROM screening_seeds s WHERE s.title_id = t.id)
                    OR EXISTS (SELECT 1 FROM title_reactions r WHERE r.title_id = t.id)
                    OR EXISTS (SELECT 1 FROM watch_status w WHERE w.title_id = t.id)
                    OR EXISTS (SELECT 1 FROM title_trailers tt WHERE tt.title_id = t.id AND tt.status = 'matched'))
             ORDER BY t.id
             LIMIT %s
            """, (limit,)).fetchall()]


def screening_insert_run(p: Any, *, reason: str, pool_n: int, eligible_n: int, scored_n: int, tmdb_calls: int,
                         top: Sequence[Mapping[str, Any]], is_test: bool = False,
                         conn: psycopg.Connection | None = None) -> int:
    """`p` is a screening.recs.Profile. Append-only (db/053)."""
    with _brief_conn(conn) as c:
        return int(c.execute(
            """
            INSERT INTO screening_rec_runs (reason, mean_vec, love_vec, ni_vec, love_count, ni_count, neutral_count,
                                            seed_count, notes_weight, pool_n, eligible_n, scored_n, tmdb_calls,
                                            top, is_test)
            VALUES (%s, %s::extensions.halfvec, %s::extensions.halfvec, %s::extensions.halfvec, %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (reason, _vec_text(p.mean) if p.mean else None, _vec_text(p.love) if p.love is not None else None,
             _vec_text(p.ni) if p.ni is not None else None, p.love_count, p.ni_count, p.neutral_count,
             p.seed_count, p.notes_weight, pool_n, eligible_n, scored_n, tmdb_calls, Jsonb(list(top)), is_test),
        ).fetchone()[0])


def title_scores_upsert(scores: Sequence[Any], run_id: int, *, conn: psycopg.Connection | None = None) -> int:
    """`scores` are screening.recs.Scored: one row per title, replaced in
    place. One transaction: a run's scores land whole or not at all."""
    if not scores:
        return 0
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO title_scores (title_id, score, because_title_id, components, run_id, scored_at)
            VALUES (%s, %s, %s, %s, %s, now())
            ON CONFLICT (title_id) DO UPDATE SET score = EXCLUDED.score, because_title_id = EXCLUDED.because_title_id,
                                                 components = EXCLUDED.components, run_id = EXCLUDED.run_id,
                                                 scored_at = now()
            """,
            [(s.title_id, max(-50.0, min(50.0, float(s.score))),
              s.because if s.because != s.title_id else None, Jsonb(dict(s.components)), run_id) for s in scores])
    return len(scores)


def screening_seen_pass_count(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute("SELECT count(*) FROM screening_seen_pass WHERE NOT is_test").fetchone()[0])


def screening_seen_pass_write(rows: Sequence[tuple[int, str]], *, conn: psycopg.Connection | None = None) -> int:
    """The seen-it pass, once: (title_id, group) in order. Written only while
    no real row exists (one transaction, locked), so it is never topped up
    or rewritten."""
    if not rows:
        return 0
    with _brief_conn(conn) as c, c.transaction():
        c.execute("SELECT pg_advisory_xact_lock(hashtext('screening_seen_pass'))")
        if c.execute("SELECT EXISTS (SELECT 1 FROM screening_seen_pass WHERE NOT is_test)").fetchone()[0]:
            return 0
        with c.cursor() as cur:
            cur.executemany("INSERT INTO screening_seen_pass (title_id, grp, pos) VALUES (%s, %s, %s) "
                            "ON CONFLICT (title_id) DO NOTHING",
                            [(tid, grp, i) for i, (tid, grp) in enumerate(rows)])
    return len(rows)


def screening_top(limit: int, *, conn: psycopg.Connection | None = None) -> list[dict[str, Any]]:
    """screening_for_you as the web reads it (real rows), for a run's record."""
    with _brief_conn(conn) as c:
        return [{"title_id": int(r[0]), "name": r[1], "kind": r[2], "score": float(r[3]), "because": r[4]}
                for r in c.execute(
                    "SELECT title_id, name, kind, score, because_name FROM screening_for_you(%s, false) ORDER BY pos",
                    (limit,)).fetchall()]


def title_arrivals_add(title_id: int, services: Sequence[str], *, conn: psycopg.Connection | None = None) -> int:
    """Log a shelf title newly streaming on these services (once a day each;
    db/053 sets the day)."""
    if not services:
        return 0
    n = 0
    with _brief_conn(conn) as c, c.transaction():
        for svc in services:
            n += c.execute("INSERT INTO title_provider_arrivals (title_id, service, detected_on) "
                           "VALUES (%s, %s, CURRENT_DATE) ON CONFLICT DO NOTHING", (title_id, svc)).rowcount
    return n


@dataclass(frozen=True)
class ReleaseEvent:
    title_id: int
    tmdb_id: int
    kind: str
    name: str
    #: release, episode or arrival.
    what: str
    event_key: str
    service: str | None
    alerted: bool


def screening_events(day: date | None = None, *, conn: psycopg.Connection | None = None) -> list[ReleaseEvent]:
    """db/053 screening_events_on: the day's (today's, by default) events for
    the owner's Want and Watching titles."""
    with _brief_conn(conn) as c:
        return [ReleaseEvent(int(r[0]), int(r[1]), r[2], r[3], r[4], r[5], r[6], bool(r[7])) for r in c.execute(
            "SELECT title_id, tmdb_id, kind, name, what, event_key, service, alerted "
            "FROM screening_events_on(%s::date)", (day,)).fetchall()]


_RELEASE_PUSH_LOCK: Final = "SELECT pg_advisory_xact_lock(hashtext('release_pushes'))"


def release_push(events: Sequence[ReleaseEvent], send: Callable[[Sequence[ReleaseEvent]], int | None], *,
                 test: bool = False, conn: psycopg.Connection | None = None) -> int | None:
    """One release push, recorded with every event it announced, in one
    transaction. A REAL push re-checks under the lock: no real push today
    yet, and only events never alerted (db/053 refuses a second push a day
    and an event twice anyway). `send(events)` pushes what is left and
    returns the notification id; it runs only once the database has said
    yes. Returns the release_pushes id, or None when nothing is left to say.
    A TEST push (`test`) is exempt from both rules."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(_RELEASE_PUSH_LOCK)
        todo = list(events)
        if not test:
            if c.execute("SELECT EXISTS (SELECT 1 FROM release_pushes WHERE local_day = owner_today() "
                         "AND NOT is_test)").fetchone()[0]:
                return None
            done = {(int(r[0]), r[1]) for r in c.execute(
                "SELECT title_id, event_key FROM release_alerts WHERE NOT is_test AND title_id = ANY (%s)",
                ([e.title_id for e in todo],)).fetchall()}
            todo = [e for e in todo if (e.title_id, e.event_key) not in done]
            if not todo:
                return None
        notification_id = send(todo)
        push_id = int(c.execute(
            "INSERT INTO release_pushes (notification_id, local_day, is_test) VALUES (%s, CURRENT_DATE, %s) "
            "RETURNING id", (notification_id, test)).fetchone()[0])
        with c.cursor() as cur:
            cur.executemany("INSERT INTO release_alerts (push_id, title_id, event_key, service) VALUES (%s, %s, %s, %s)",
                            [(push_id, e.title_id, e.event_key, e.service) for e in todo])
    return push_id


def screening_test_push_title(title_id: int | None = None, *,
                              conn: psycopg.Connection | None = None) -> ReleaseEvent | None:
    """What a TEST release push announces: `title_id` if it is a real title,
    else the newest Want or Watching title (one with a tonight service
    first), shaped as today's release or episode."""
    with _brief_conn(conn) as c:
        r = c.execute(
            """
            SELECT t.id, t.tmdb_id, t.kind, t.name, t.tonight[1]
              FROM titles t LEFT JOIN v_watch_current c ON c.title_id = t.id
             WHERE NOT t.is_test
               AND (CASE WHEN %(id)s::bigint IS NULL THEN c.status IN ('want', 'watching')
                         ELSE t.id = %(id)s::bigint END)
             ORDER BY (cardinality(t.tonight) = 0), c.moved_at DESC NULLS LAST, t.id DESC
             LIMIT 1
            """, {"id": title_id}).fetchone()
    if r is None:
        return None
    what = "episode" if r[2] == "tv" else "release"
    return ReleaseEvent(int(r[0]), int(r[1]), r[2], r[3], what, f"{what}:{date.today().isoformat()}", r[4], False)


def queue_enqueue(kind: str, payload: Mapping[str, Any], run_after: datetime, *,
                  conn: psycopg.Connection | None = None) -> int:
    """Queue one job for the worker's poller (job_queue, db/020)."""
    if run_after.tzinfo is None:
        raise LedgerError("run_after must be timezone-aware.")
    with _brief_conn(conn) as c:
        return int(c.execute("INSERT INTO job_queue (kind, payload, run_after) VALUES (%s, %s, %s) RETURNING id",
                             (kind, Jsonb(dict(payload)), run_after)).fetchone()[0])


def record_resolution_attempt(
    commitment_id: int,
    result: AttemptResult = "deferred",
    reason: str | None = None,
    purpose: AttemptPurpose = "resolve",
) -> None:
    """Note that a resolution attempt did not produce an answer.

    Counted, not summed into a column, because "how long did we wait and why"
    is worth being able to ask later — and because `commitments` is immutable,
    which is the point of it.

    Both `deferred` and `error` count against the cap. An adapter that raises
    every sweep is no more resolvable than one that keeps saying "not yet".

    An ``'answered'`` attempt is never written alone: `add_resolution` and
    `add_closing_snapshot` write it with the answer, in one transaction.
    """
    if result == "answered":
        raise LedgerError(
            "an answered attempt is written with its resolution or snapshot, "
            "in the same transaction — never on its own"
        )
    with _pool().connection() as conn, conn.cursor() as cur:
        _insert_attempt(cur, commitment_id, result, reason, purpose)


def _insert_attempt(
    cur: Any,
    commitment_id: int,
    result: AttemptResult,
    reason: str | None,
    purpose: AttemptPurpose,
) -> None:
    cur.execute(
        """
        INSERT INTO resolution_attempts
            (commitment_id, result, reason, purpose)
        VALUES (%s, %s, %s, %s)
        """,
        (commitment_id, result, reason[:2000] if reason else None, purpose),
    )


# ---------------------------------------------------------------------------
# Reads — the resolution sweep's one query.
# ---------------------------------------------------------------------------

_DUE_SQL: Final = """
    SELECT c.id, c.agent_id, a.slug, a.is_test, c.kind, c.thesis, c.confidence,
           c.payload, c.committed_at, c.resolves_after,
           -- Counted here rather than in the worker: the bounded-defer
           -- thresholds must not depend on a worker's clock or its memory of
           -- previous sweeps. Both come off the database.
           -- purpose = 'resolve' is LOAD-BEARING, not tidiness. Resolution and
           -- capture share this table but NOT their budgets: each has its own
           -- DeferPolicy. Counting both here spent the resolution budget on
           -- capture waits, so a commitment whose market legitimately sat open
           -- past its expected close burned 12 resolution attempts while
           -- capture was still correctly waiting, and was then voided. A void
           -- is permanent (resolutions.commitment_id is UNIQUE), so the row
           -- died of bookkeeping while every component worked. The capture
           -- query below has always filtered; this one had not.
           (SELECT count(*) FROM resolution_attempts ra
             WHERE ra.commitment_id = c.id
               AND ra.purpose = 'resolve') AS attempts,
           now() - c.resolves_after AS overdue_by,
           c.closes_at,
           COALESCE(
               json_agg(
                   json_build_object(
                       'subject',   l.subject,
                       'market',    l.market,
                       'line',      l.line,
                       'direction', l.direction,
                       'size',      l.size
                   ) ORDER BY l.leg_index
               ) FILTER (WHERE l.id IS NOT NULL),
               '[]'::json
           ) AS legs
      FROM commitments c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN legs l ON l.commitment_id = c.id
      LEFT JOIN resolutions r ON r.commitment_id = c.id
     WHERE (%(due_only)s = false OR c.resolves_after <= now())
       AND r.id IS NULL
       AND (%(agent_id)s::smallint IS NULL OR c.agent_id = %(agent_id)s)
       AND (%(include_test)s OR a.is_test = false)
     -- Grouping by both primary keys lets Postgres functionally determine
     -- every other selected column of `agents` and `commitments`. Listing the
     -- columns individually instead is how `a.is_test` got missed once.
     GROUP BY c.id, a.id
     -- STARVATION GUARD. The sweep reads one page (sweep_limit). Ordered by
     -- deadline alone, a backlog larger than the page kept handing back the
     -- same oldest rows, and the rest were never asked at all; then, past
     -- max_overdue, core gave up on them unseen. Now: rows never attempted
     -- first, then the one whose last attempt is oldest. Every due row is
     -- tried within ceil(n / limit) sweeps (tests_live/test_sweep_order.py).
     ORDER BY (SELECT max(ra.attempted_at) FROM resolution_attempts ra
                WHERE ra.commitment_id = c.id AND ra.purpose = 'resolve') ASC NULLS FIRST,
              c.resolves_after ASC, c.id ASC
     LIMIT %(limit)s
"""


def due_for_resolution(
    agent_id: int | None = None,
    limit: int = 100,
    *,
    include_test: bool = True,
) -> list[PendingCommitment]:
    """Commitments past `resolves_after` with no resolution row yet.

    Never-attempted rows first, then the oldest last attempt, then the oldest
    deadline: a backlog bigger than one page drains fairly instead of
    re-serving the same rows while the rest starve. Legs come
    back in `leg_index` order — the same order they were passed to `commit()`,
    which is what lets `resolve()` line them up positionally.

    This is an **operational** read, not a scoring read. The resolution sweep
    must see harness agents or the fake agent never resolves, so `include_test`
    defaults to True. Anything that computes a track record wants
    `include_test=False` — and more likely wants its own query built with
    `TRACK_RECORD_FILTER`, because a scorer has no business looking at the
    unresolved set in the first place. Every row also carries `is_test`.
    """
    return _unresolved(agent_id, limit, include_test, due_only=True)


def open_commitments(
    agent_id: int | None = None,
    limit: int = 200,
    *,
    include_test: bool = True,
) -> list[PendingCommitment]:
    """Every unresolved commitment, whether or not it is due yet.

    This is what an agent needs to avoid committing twice to the same thing.
    `due_for_resolution` deliberately cannot answer it: a position opened ten
    minutes ago with a six-hour horizon is not due, so it is invisible there —
    and an agent that can't see it will re-enter the same trade on every tick
    until it is.

    Exposed through `BaseAgent.open_commitments()` rather than as a fifth hook,
    so the four-hook contract is unchanged and no adapter writes SQL.
    """
    return _unresolved(agent_id, limit, include_test, due_only=False)


_CAPTURE_SQL: Final = """
    SELECT c.id, c.agent_id, a.slug, a.is_test, c.kind, c.thesis, c.confidence,
           c.payload, c.committed_at, c.resolves_after,
           (SELECT count(*) FROM resolution_attempts ra
             WHERE ra.commitment_id = c.id AND ra.purpose = 'capture')
             AS attempts,
           now() - c.closes_at AS overdue_by,
           c.closes_at,
           COALESCE(
               json_agg(
                   json_build_object(
                       'subject',   l.subject,
                       'market',    l.market,
                       'line',      l.line,
                       'direction', l.direction,
                       'size',      l.size
                   ) ORDER BY l.leg_index
               ) FILTER (WHERE l.id IS NOT NULL),
               '[]'::json
           ) AS legs
      FROM commitments c
      JOIN agents a ON a.id = c.agent_id
      LEFT JOIN legs l ON l.commitment_id = c.id
      LEFT JOIN closing_snapshots s ON s.commitment_id = c.id
     WHERE c.closes_at IS NOT NULL
       AND c.closes_at <= now()
       AND s.id IS NULL
       AND (%(agent_id)s::smallint IS NULL OR c.agent_id = %(agent_id)s)
       AND (%(include_test)s OR a.is_test = false)
     GROUP BY c.id, a.id
     -- STARVATION GUARD, as in _DUE_SQL: never-attempted rows first, then the
     -- oldest last attempt, then the oldest close. A close happens once, so a
     -- row the page never reached was the worst case of all.
     ORDER BY (SELECT max(ra.attempted_at) FROM resolution_attempts ra
                WHERE ra.commitment_id = c.id AND ra.purpose = 'capture') ASC NULLS FIRST,
              c.closes_at ASC, c.id ASC
     LIMIT %(limit)s
"""


def due_for_capture(
    agent_id: int | None = None,
    limit: int = 100,
    *,
    include_test: bool = True,
) -> list[PendingCommitment]:
    """Commitments past their close with no snapshot yet.

    Never-attempted rows first, then the oldest last attempt, then the oldest
    close. A missed snapshot is permanent data loss (the close happens once),
    so no row may wait behind a page of rows that keep deferring: every due
    row gets an attempt within ceil(n / limit) sweeps.

    A `missed` tombstone counts as a snapshot and removes the row from this
    set, which is what stops a permanently uncapturable commitment being
    retried forever.
    """
    with _pool().connection() as conn:
        rows = conn.execute(
            _CAPTURE_SQL,
            {"agent_id": agent_id, "limit": limit, "include_test": include_test},
        ).fetchall()

    return [
        PendingCommitment(
            id=row[0], agent_id=row[1], agent_slug=row[2], is_test=row[3],
            kind=row[4], thesis=row[5], confidence=row[6], payload=row[7],
            committed_at=row[8], resolves_after=row[9],
            attempts=row[10], overdue_by=row[11], closes_at=row[12],
            legs=_legs_from_json(row[13]),
        )
        for row in rows
    ]


def _legs_from_json(rows: Sequence[dict[str, Any]]) -> tuple[Leg, ...]:
    return tuple(
        Leg(
            subject=leg["subject"],
            market=leg["market"],
            line=_num(leg["line"]),
            direction=leg["direction"],
            size=_num(leg["size"]),
        )
        for leg in rows
    )


def _unresolved(
    agent_id: int | None,
    limit: int,
    include_test: bool,
    *,
    due_only: bool,
) -> list[PendingCommitment]:
    with _pool().connection() as conn:
        rows = conn.execute(
            _DUE_SQL,
            {
                "agent_id": agent_id,
                "limit": limit,
                "include_test": include_test,
                "due_only": due_only,
            },
        ).fetchall()

    return [
        PendingCommitment(
            id=row[0],
            agent_id=row[1],
            agent_slug=row[2],
            is_test=row[3],
            kind=row[4],
            thesis=row[5],
            confidence=row[6],
            payload=row[7],
            committed_at=row[8],
            resolves_after=row[9],
            attempts=row[10],
            overdue_by=row[11],
            closes_at=row[12],
            legs=_legs_from_json(row[13]),
        )
        for row in rows
    ]


# ---------------------------------------------------------------------------
# The Arsenal (db/054; Chat 5 Phase 1; workers/arsenal/). The worker writes
# the pool, the seeds' embeddings, verification, the pool-run log and the
# drops (through arsenal_pick_drop); the owner writes reactions (the web).
# Narrow reads only: no SELECT *, and no vector is ever read back (the
# near-duplicate check runs inside Postgres, arsenal_near_dup).
# ---------------------------------------------------------------------------

ARSENAL_VERIFY_KIND: Final = "arsenal_verify"


@dataclass(frozen=True)
class ArsenalOpenBatch:
    run_id: int
    batch_id: str
    model: str
    submitted_at: datetime


@dataclass(frozen=True)
class ArsenalPoolStatus:
    """Real rows only. 'ready' is verified or corrected, still in the pool."""
    refs_ready: int
    refs_pending: int
    words_ready: int
    words_pending: int
    #: Categories with at least one ready reference.
    ready_categories: tuple[str, ...]
    last_submitted_at: datetime | None
    open_batch: ArsenalOpenBatch | None
    #: Verified or corrected, not held, but with no outcome check on record
    #: yet (db/057): the picker cannot take them until arsenal_outcome runs.
    refs_unchecked: int = 0


#: tests_live runs this exact text. An item with an ACTIVE hold (db/056
#: v_arsenal_active_holds: a hold with no release) is never ready: the
#: picker skips it, so counting it would hide a short pool. Nor is a
#: reference with no outcome check on record (db/057): it is counted apart.
ARSENAL_POOL_STATUS_SQL: Final = """
    SELECT
        (SELECT count(*) FROM arsenal_refs r
          WHERE NOT r.is_test AND r.status = 'pool' AND r.verification IN ('verified', 'corrected')
            AND NOT EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id)
            AND EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id)),
        (SELECT count(*) FROM arsenal_refs WHERE NOT is_test AND status = 'pool' AND verification = 'pending'),
        (SELECT count(*) FROM arsenal_words w
          WHERE NOT w.is_test AND w.status = 'pool' AND w.verification IN ('verified', 'corrected')
            AND NOT EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.word_id = w.id)),
        (SELECT count(*) FROM arsenal_words WHERE NOT is_test AND status = 'pool' AND verification = 'pending'),
        (SELECT coalesce(array_agg(DISTINCT r.category ORDER BY r.category), '{}') FROM arsenal_refs r
          WHERE NOT r.is_test AND r.status = 'pool' AND r.verification IN ('verified', 'corrected')
            AND NOT EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id)
            AND EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id)),
        (SELECT max(created_at) FROM arsenal_pool_runs WHERE NOT is_test AND kind = 'batch' AND status = 'submitted'),
        (SELECT count(*) FROM arsenal_refs r
          WHERE NOT r.is_test AND r.status = 'pool' AND r.verification IN ('verified', 'corrected')
            AND NOT EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id)
            AND NOT EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id))
"""

#: The newest real batch submitted and not yet collected or failed.
ARSENAL_OPEN_BATCH_SQL: Final = """
    SELECT s.id, s.batch_id, s.model, s.created_at
      FROM arsenal_pool_runs s
     WHERE s.kind = 'batch' AND s.status = 'submitted' AND NOT s.is_test
       AND NOT EXISTS (SELECT 1 FROM arsenal_pool_runs x
                        WHERE x.run_id = s.id AND x.status IN ('collected', 'failed'))
     ORDER BY s.id DESC
     LIMIT 1
"""


def arsenal_open_batch(*, conn: psycopg.Connection | None = None) -> ArsenalOpenBatch | None:
    with _brief_conn(conn) as c:
        row = c.execute(ARSENAL_OPEN_BATCH_SQL).fetchone()
    return None if row is None else ArsenalOpenBatch(int(row[0]), str(row[1]), str(row[2] or ""), row[3])


def arsenal_pool_status(*, conn: psycopg.Connection | None = None) -> ArsenalPoolStatus:
    with _brief_conn(conn) as c:
        r = c.execute(ARSENAL_POOL_STATUS_SQL).fetchone()
        open_batch = arsenal_open_batch(conn=c)
    return ArsenalPoolStatus(int(r[0]), int(r[1]), int(r[2]), int(r[3]), tuple(r[4] or ()), r[5], open_batch,
                             int(r[6]))


def arsenal_recent_keys(limit: int = 60, *, conn: psycopg.Connection | None = None) -> list[str]:
    """The newest real pool keys: the prompt's never-repeat list. Pool rows
    only (db/059): a burst of Arm Me cards must not push the pool's own keys
    out of it; a pool card that repeats an arm card's key is a UNIQUE skip."""
    with _brief_conn(conn) as c:
        return [r[0] for r in c.execute(
            "SELECT canonical_key FROM arsenal_refs WHERE NOT is_test AND origin_kind = 'pool' "
            "ORDER BY id DESC LIMIT %s", (limit,)).fetchall()]


def arsenal_proposed(*, conn: psycopg.Connection | None = None) -> list[tuple[str, str, str]]:
    """(canonical_key, title, category) of EVERY real reference ever
    proposed, any status and origin, the seeds apart (they ride in the canon
    list), NEWEST FIRST. The prompts list a relevant slice of it
    (cards.cap_proposed, owner 2026-11-04); the database's UNIQUE key and the
    near-duplicate check still see every one."""
    with _brief_conn(conn) as c:
        return [(r[0], r[1], r[2]) for r in c.execute(
            "SELECT canonical_key, title, category FROM arsenal_refs WHERE NOT is_test AND status <> 'seed' "
            "ORDER BY id DESC").fetchall()]


@dataclass(frozen=True)
class ArsenalCategoryCount:
    """One category's real pool references, active holds left out. ready:
    verified or corrected with an outcome check on record (what the picker
    can take). in_flight: on its way there (verification pending, or
    verified with the check still to run)."""
    ready: int
    in_flight: int


#: tests_live runs this exact text. ready matches ARSENAL_POOL_STATUS_SQL's
#: refs_ready, split by category; in_flight is its refs_pending plus
#: refs_unchecked (a pending item with an active hold is left out too).
ARSENAL_CATEGORY_COUNTS_SQL: Final = """
    SELECT r.category,
           count(*) FILTER (WHERE r.verification IN ('verified', 'corrected')
                              AND EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id)),
           count(*) FILTER (WHERE r.verification = 'pending'
                               OR (r.verification IN ('verified', 'corrected')
                                   AND NOT EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id)))
      FROM arsenal_refs r
     WHERE NOT r.is_test AND r.status = 'pool'
       AND NOT EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id)
     GROUP BY r.category
"""


def arsenal_category_counts(*, conn: psycopg.Connection | None = None) -> dict[str, ArsenalCategoryCount]:
    """category -> its counts; a category with no pool row is absent."""
    with _brief_conn(conn) as c:
        return {r[0]: ArsenalCategoryCount(int(r[1]), int(r[2]))
                for r in c.execute(ARSENAL_CATEGORY_COUNTS_SQL).fetchall()}


def arsenal_recent_lemmas(limit: int = 60, *, conn: psycopg.Connection | None = None) -> list[str]:
    with _brief_conn(conn) as c:
        return [r[0] for r in c.execute(
            "SELECT lemma FROM arsenal_words WHERE NOT is_test ORDER BY id DESC LIMIT %s", (limit,)).fetchall()]


@dataclass(frozen=True)
class ArsenalPoolRef:
    """An undropped verified or corrected real reference: what the item 5
    outcome check reads (scripts.arsenal_outcome_check)."""
    ref: "ArsenalRefToVerify"
    held: bool


def arsenal_undropped_checked_refs(*, conn: psycopg.Connection | None = None) -> list[ArsenalPoolRef]:
    with _brief_conn(conn) as c:
        ids = [(int(r[0]), bool(r[1])) for r in c.execute(
            "SELECT r.id, EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id) FROM arsenal_refs r "
            "WHERE NOT r.is_test AND r.status = 'pool' AND r.verification IN ('verified', 'corrected') "
            "ORDER BY r.id").fetchall()]
        out = []
        for ref_id, held in ids:
            ref = arsenal_ref_to_verify(ref_id, conn=c)
            if ref is not None:
                out.append(ArsenalPoolRef(ref, held))
    return out


def arsenal_hold(*, ref_id: int | None = None, word_id: int | None = None, reason: str, detail: str | None,
                 conn: psycopg.Connection | None = None) -> int:
    """One arsenal_holds row (db/055, append-only): out of every drop."""
    if (ref_id is None) == (word_id is None):
        raise LedgerError("arsenal_hold: exactly one of ref_id and word_id")
    with _brief_conn(conn) as c:
        return int(c.execute(
            "INSERT INTO arsenal_holds (ref_id, word_id, reason, detail) VALUES (%s, %s, %s, %s) RETURNING id",
            (ref_id, word_id, reason, detail[:500] if detail else None)).fetchone()[0])


ARSENAL_OUTCOME_KIND: Final = "arsenal_outcome"
#: db/057: a ready real reference with no outcome check on record and no
#: active hold. tests_live runs this exact text.
ARSENAL_UNCHECKED_SQL: Final = """
    SELECT r.id FROM arsenal_refs r
     WHERE NOT r.is_test AND r.status = 'pool' AND r.verification IN ('verified', 'corrected')
       AND NOT EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id)
       AND NOT EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id)
     ORDER BY r.id
"""


def arsenal_unchecked_refs(*, conn: psycopg.Connection | None = None) -> list["ArsenalRefToVerify"]:
    """What the worker's outcome check reads (arsenal/outcome.py)."""
    with _brief_conn(conn) as c:
        ids = [int(r[0]) for r in c.execute(ARSENAL_UNCHECKED_SQL).fetchall()]
        return [r for r in (arsenal_ref_to_verify(i, conn=c) for i in ids) if r is not None]


def arsenal_record_outcome(ref_id: int, *, conflict: bool, votes: str, page: str | None, note: str | None,
                           controls: str, source: str, conn: psycopg.Connection | None = None
                           ) -> tuple[int, int | None]:
    """One arsenal_outcome_checks row (db/057, append-only; its guard checks
    the votes against the flag and that every control passed) and, for a
    conflict, the arsenal_holds row, in ONE transaction. (check id, hold id)."""
    with _brief_conn(conn) as c, c.transaction():
        test = c.execute("SELECT is_test FROM arsenal_refs WHERE id = %s", (ref_id,)).fetchone()
        check_id = int(c.execute(
            "INSERT INTO arsenal_outcome_checks (ref_id, conflict, votes, page, note, controls, source, is_test) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (ref_id, conflict, votes, page[:300] if page else None, note[:500] if note else None, controls, source,
             bool(test[0]) if test else False)).fetchone()[0])
        hold_id = None
        if conflict:
            hold_id = int(c.execute(
                "INSERT INTO arsenal_holds (ref_id, reason, detail) VALUES (%s, 'outcome_conflict', %s) RETURNING id",
                (ref_id, note[:500] if note else None)).fetchone()[0])
    return check_id, hold_id


def arsenal_queue_outcome(reason: str, *, conn: psycopg.Connection | None = None) -> int:
    """Queue one outcome check run (arsenal/outcome.py check_unchecked)."""
    return queue_enqueue(ARSENAL_OUTCOME_KIND, {"reason": reason}, datetime.now(timezone.utc), conn=conn)


#: db/059: queued by the database when the owner saves a pending Arm Me card
#: (arsenal_saves_queue_verify, once per reference ever); arsenal/arm.py.
ARSENAL_ARM_VERIFY_KIND: Final = "arsenal_arm_verify"


@dataclass(frozen=True)
class ArsenalArmState:
    """Where a saved Arm Me card stands (arsenal/arm.py)."""
    status: str
    verification: str
    is_test: bool
    #: An outcome check on record (db/057).
    checked: bool
    #: An active hold (db/056 v_arsenal_active_holds).
    held: bool


#: tests_live runs this exact text.
ARSENAL_ARM_STATE_SQL: Final = """
    SELECT r.status, r.verification, r.is_test,
           EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id),
           EXISTS (SELECT 1 FROM v_arsenal_active_holds h WHERE h.ref_id = r.id)
      FROM arsenal_refs r WHERE r.id = %s
"""


def arsenal_arm_state(ref_id: int, *, conn: psycopg.Connection | None = None) -> ArsenalArmState | None:
    with _brief_conn(conn) as c:
        r = c.execute(ARSENAL_ARM_STATE_SQL, (ref_id,)).fetchone()
    return None if r is None else ArsenalArmState(r[0], r[1], bool(r[2]), bool(r[3]), bool(r[4]))


#: STRANDED SAVES (owner, 2026-11-03; arsenal/arm.py sweep_job): Arm Me cards
#: in the owner's saved set that never finished verify-on-save: still
#: pending, or verified/corrected with no outcome check on record, with no
#: arsenal_arm_verify job queued or running for them (db/059 queues ONE,
#: ever, so a job that failed for good leaves the card "Checking…" forever),
#: saved more than `min_age_h` hours ago (the queue's own chance first).
#: Real cards only; oldest save first. tests_live runs this exact text.
ARSENAL_STRANDED_SAVES_SQL: Final = """
    SELECT r.id
      FROM v_arsenal_saved s
      JOIN arsenal_refs r ON r.id = s.ref_id
     WHERE r.status = 'arm' AND NOT r.is_test AND NOT s.is_test
       AND (r.verification = 'pending'
            OR (r.verification IN ('verified', 'corrected')
                AND NOT EXISTS (SELECT 1 FROM arsenal_outcome_checks oc WHERE oc.ref_id = r.id)))
       AND NOT EXISTS (SELECT 1 FROM job_queue q
                        WHERE q.kind = 'arsenal_arm_verify' AND q.payload ->> 'ref_id' = r.id::text
                          AND q.status IN ('queued', 'running'))
       AND s.saved_at < now() - make_interval(hours => %(min_age_h)s)
     ORDER BY s.saved_at, r.id
     LIMIT %(limit)s
"""


def arsenal_stranded_saves(limit: int, min_age_h: int, *, conn: psycopg.Connection | None = None) -> list[int]:
    with _brief_conn(conn) as c:
        return [int(r[0]) for r in c.execute(ARSENAL_STRANDED_SAVES_SQL,
                                             {"limit": limit, "min_age_h": min_age_h}).fetchall()]


@dataclass(frozen=True)
class ArsenalHold:
    id: int
    ref_id: int | None
    word_id: int | None
    reason: str
    released: bool


def arsenal_holds_by_id(hold_ids: Sequence[int], *, conn: psycopg.Connection | None = None) -> list[ArsenalHold]:
    with _brief_conn(conn) as c:
        return [ArsenalHold(int(r[0]), r[1], r[2], r[3], bool(r[4])) for r in c.execute(
            "SELECT h.id, h.ref_id, h.word_id, h.reason, "
            "EXISTS (SELECT 1 FROM arsenal_hold_releases x WHERE x.hold_id = h.id) "
            "FROM arsenal_holds h WHERE h.id = ANY(%s) ORDER BY h.id", (list(hold_ids),)).fetchall()]


def arsenal_release_hold(hold_id: int, reason: str, *, conn: psycopg.Connection | None = None) -> int:
    """db/056 arsenal_release_hold: one append-only release (a hold is
    released at most once). Returns the release's id."""
    with _brief_conn(conn) as c:
        return int(c.execute("SELECT arsenal_release_hold(%s, %s)", (hold_id, reason)).fetchone()[0])


def arsenal_seed_lemmas(*, conn: psycopg.Connection | None = None) -> list[str]:
    """The owner's known words (db/055 status 'seed'): never a Power Word."""
    with _brief_conn(conn) as c:
        return [r[0] for r in c.execute(
            "SELECT lemma FROM arsenal_words WHERE status = 'seed' AND NOT is_test ORDER BY lemma").fetchall()]


def arsenal_seeds(*, conn: psycopg.Connection | None = None) -> list[tuple[str, str, str]]:
    """(canonical_key, title, source_work) of every seed: taste, never repeat."""
    with _brief_conn(conn) as c:
        return [(r[0], r[1], r[2]) for r in c.execute(
            "SELECT canonical_key, title, source_work FROM arsenal_refs "
            "WHERE status = 'seed' AND NOT is_test ORDER BY id").fetchall()]


def arsenal_weights(*, conn: psycopg.Connection | None = None) -> dict[tuple[str, str], float]:
    """(dim, key) -> weight, from db/054 arsenal_weights()."""
    with _brief_conn(conn) as c:
        return {(r[0], r[1]): float(r[2]) for r in c.execute(
            "SELECT dim, key, weight FROM arsenal_weights()").fetchall()}


_ARSENAL_RUN_COUNTS: Final = ("refs_requested", "words_requested", "inserted_refs", "inserted_words", "skipped_dup",
                              "skipped_invalid", "verified", "corrected", "unverified", "rejected")


def arsenal_log_run(kind: str, status: str, *, run_id: int | None = None, batch_id: str | None = None,
                    model: str | None = None, cost_usd: Decimal | None = None, note: str | None = None,
                    quotas: Mapping[str, int] | None = None,
                    refusals: Mapping[str, Mapping[str, int]] | None = None,
                    conn: psycopg.Connection | None = None, **counts: int) -> int:
    """One arsenal_pool_runs row (append-only). Returns its id. `quotas`
    (db/061): a 'submitted' run's target references per category.
    `refusals` (db/064): a 'collected' run's refusals by category ("words",
    "unknown") and reason (duplicate_key, near_dup, invalid_field, other)."""
    unknown = set(counts) - set(_ARSENAL_RUN_COUNTS)
    if unknown:
        raise LedgerError(f"arsenal_log_run: unknown count(s) {sorted(unknown)}")
    if quotas is not None and status != "submitted":
        raise LedgerError("arsenal_log_run: quotas belong on the 'submitted' run")
    if refusals is not None and status != "collected":
        raise LedgerError("arsenal_log_run: refusals belong on the 'collected' run")
    cols = ["kind", "status", "run_id", "batch_id", "model", "cost_usd", "note", *counts]
    vals = [kind, status, run_id, batch_id, model, cost_usd if cost_usd is not None else Decimal(0),
            note[:500] if note else None, *counts.values()]
    if quotas is not None:
        cols.append("quotas")
        vals.append(Jsonb({str(k): int(v) for k, v in quotas.items()}))
    if refusals:
        cols.append("refusals")
        vals.append(Jsonb({str(c): {str(r): int(n) for r, n in reasons.items() if n}
                           for c, reasons in refusals.items() if any(reasons.values())}))
    with _brief_conn(conn) as c:
        return int(c.execute(
            f"INSERT INTO arsenal_pool_runs ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))}) RETURNING id",
            vals).fetchone()[0])


@dataclass(frozen=True)
class ArsenalCardIn:
    """A validated card from the model (workers/arsenal/cards.py)."""
    canonical_key: str
    category: str
    title: str
    origin: str
    meaning: str
    deploy_line: str
    room: str
    source_work: str
    quote: str | None
    quote_by: str | None
    source_kind: str
    source_page: str | None


@dataclass(frozen=True)
class ArsenalWordIn:
    lemma: str
    meaning: str
    room: str
    sentence: str


def arsenal_near_dup(vector: Sequence[float], threshold: float, *, conn: psycopg.Connection | None = None) -> bool:
    """db/054 arsenal_near_dup: the vector goes in, a boolean comes out."""
    with _brief_conn(conn) as c:
        # ::real: the function takes real; a Python float binds as double.
        return bool(c.execute("SELECT arsenal_near_dup(%s::extensions.halfvec, %s::real)",
                              (_vec_text(vector), threshold)).fetchone()[0])


#: tests/ checks the text: a pool card, or (db/062) a finished title's card.
ARSENAL_INSERT_REF_SQL: Final = """
    INSERT INTO arsenal_refs (canonical_key, category, title, origin, meaning, deploy_line, room, source_work,
                              quote, quote_by, source_kind, source_page, status, origin_kind, pool_run_id,
                              source_title_id, embedding)
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'pool', %s, %s, %s, %s::extensions.halfvec)
    ON CONFLICT (canonical_key) DO NOTHING
    RETURNING id
"""


def arsenal_insert_ref(card: ArsenalCardIn, *, pool_run_id: int | None, vector: Sequence[float] | None,
                       source_title_id: int | None = None, conn: psycopg.Connection | None = None) -> int | None:
    """A new real pool reference, pending. None when the key already exists
    (UNIQUE canonical_key: never a repeat). With `source_title_id` it is a
    finished title's card (db/062 origin 'title_hook')."""
    origin = "pool" if source_title_id is None else "title_hook"
    with _brief_conn(conn) as c:
        row = c.execute(
            ARSENAL_INSERT_REF_SQL,
            (card.canonical_key, card.category, card.title, card.origin, card.meaning, card.deploy_line, card.room,
             card.source_work, card.quote, card.quote_by, card.source_kind, card.source_page, origin, pool_run_id,
             source_title_id, _vec_text(vector) if vector is not None else None)).fetchone()
    return None if row is None else int(row[0])


def arsenal_insert_word(word: ArsenalWordIn, *, pool_run_id: int | None,
                        conn: psycopg.Connection | None = None) -> int | None:
    """A new real Power Word, pending. None when the lemma already exists."""
    with _brief_conn(conn) as c:
        row = c.execute(
            "INSERT INTO arsenal_words (lemma, meaning, room, sentence, pool_run_id) VALUES (%s, %s, %s, %s, %s) "
            "ON CONFLICT (lemma) DO NOTHING RETURNING id",
            (word.lemma, word.meaning, word.room, word.sentence, pool_run_id)).fetchone()
    return None if row is None else int(row[0])


# ------------------------------------------------- the Screening Room hook (db/062)

#: Queued by the database when a title is first marked finished
#: (watch_status_title_hook, once per title ever); arsenal/hook.py.
ARSENAL_TITLE_HOOK_KIND: Final = "arsenal_title_hook"


@dataclass(frozen=True)
class ArsenalTitleHook:
    id: int
    title_id: int
    status: str
    ref_ids: tuple[int, ...]
    word_id: int | None
    is_test: bool
    created_at: datetime
    settled_at: datetime | None
    note: str | None


def arsenal_title_hook(hook_id: int, *, conn: psycopg.Connection | None = None) -> ArsenalTitleHook | None:
    with _brief_conn(conn) as c:
        r = c.execute("SELECT id, title_id, status, ref_ids, word_id, is_test, created_at, settled_at, note "
                      "FROM arsenal_title_hooks WHERE id = %s", (hook_id,)).fetchone()
    return None if r is None else ArsenalTitleHook(int(r[0]), int(r[1]), r[2], tuple(int(x) for x in r[3] or ()),
                                                   None if r[4] is None else int(r[4]), bool(r[5]), r[6], r[7], r[8])


@dataclass(frozen=True)
class TitleForHook:
    """What the hook's prompt reads of a finished title (db/051, db/053)."""
    id: int
    name: str
    kind: str
    year: int | None
    overview: str | None
    genres: tuple[str, ...]
    keywords: tuple[str, ...]


def arsenal_title_for_hook(title_id: int, *, conn: psycopg.Connection | None = None) -> TitleForHook | None:
    with _brief_conn(conn) as c:
        r = c.execute("SELECT id, name, kind, extract(year FROM release_date)::int, overview, genres, keywords "
                      "FROM titles WHERE id = %s", (title_id,)).fetchone()
    return None if r is None else TitleForHook(int(r[0]), r[1], r[2], r[3], r[4], tuple(r[5] or ()), tuple(r[6] or ()))


@dataclass(frozen=True)
class HookDraft:
    """What arsenal_title_hook_draft wrote: the hook's new state."""
    status: str
    ref_ids: tuple[int, ...]
    word_id: int | None
    skipped_dup: int


def _hook_rerun(c: psycopg.Connection, hook_id: int, rerun_by: str | None) -> None:
    if rerun_by is not None:
        c.execute("INSERT INTO arsenal_title_hook_reruns (hook_id, old_status, by_whom) VALUES (%s, 'failed', %s)",
                  (hook_id, rerun_by[:200]))


def arsenal_title_hook_draft(hook_id: int, title_id: int, refs: Sequence[tuple[ArsenalCardIn, Sequence[float] | None]],
                             word: ArsenalWordIn | None, *, ai_usage_id: int | None, note: str | None,
                             rerun_by: str | None = None, conn: psycopg.Connection | None = None) -> HookDraft:
    """ONE transaction: the cards (title_hook, pool, pending), the word, and
    the hook's one move: drafted with what was written, or failed when no
    card was (a key that exists is a UNIQUE skip, counted). A hand re-run of
    a failed hook (`rerun_by`) writes its arsenal_title_hook_reruns row first,
    which db/062's guard requires."""
    with _brief_conn(conn) as c, c.transaction():
        _hook_rerun(c, hook_id, rerun_by)
        ids: list[int] = []
        dup = 0
        for card, vec in refs:
            new_id = arsenal_insert_ref(card, pool_run_id=None, vector=vec, source_title_id=title_id, conn=c)
            if new_id is None:
                dup += 1
            else:
                ids.append(new_id)
        word_id = None
        if ids and word is not None:
            word_id = arsenal_insert_word(word, pool_run_id=None, conn=c)
            dup += word_id is None
        status = "drafted" if ids else "failed"
        full_note = "; ".join(x for x in (note, f"{dup} already in the Arsenal" if dup else None) if x) or None
        c.execute(HOOK_SETTLE_SQL, {"status": status, "ref_ids": ids, "word_id": word_id, "usage": ai_usage_id,
                                    "note": full_note, "id": hook_id})
    return HookDraft(status, tuple(ids), word_id, dup)


#: The hook's one move. Its note is APPENDED to any note it already carries
#: (a backfill's "backfill (by ...)" survives the draft).
HOOK_SETTLE_SQL: Final = """
    UPDATE arsenal_title_hooks
       SET status = %(status)s, ref_ids = %(ref_ids)s::bigint[], word_id = %(word_id)s, ai_usage_id = %(usage)s,
           note = left(nullif(concat_ws('; ', note, %(note)s::text), ''), 500)
     WHERE id = %(id)s
"""


#: BACKFILL (owner, 2026-11-03): real titles currently Finished with no hook
#: (finished before db/062), oldest finish first, each with its latest
#: finished move (the hook's watch_status_id). tests_live runs this text.
ARSENAL_HOOK_BACKFILL_SQL: Final = """
    SELECT c.title_id, t.name,
           (SELECT w.id FROM watch_status w WHERE w.title_id = c.title_id AND w.status = 'finished'
             ORDER BY w.created_at DESC, w.id DESC LIMIT 1)
      FROM v_watch_current c
      JOIN titles t ON t.id = c.title_id
     WHERE c.status = 'finished' AND NOT c.is_test AND NOT t.is_test
       AND NOT EXISTS (SELECT 1 FROM arsenal_title_hooks h WHERE h.title_id = c.title_id)
     ORDER BY c.finished_at, c.title_id
"""


def arsenal_hook_backfill_candidates(*, conn: psycopg.Connection | None = None) -> list[tuple[int, str, int]]:
    """(title_id, name, watch_status_id) of every real Finished title with no hook."""
    with _brief_conn(conn) as c:
        return [(int(r[0]), r[1], int(r[2])) for r in c.execute(ARSENAL_HOOK_BACKFILL_SQL).fetchall()]


def arsenal_hook_backfill(title_id: int, watch_status_id: int, by: str, *,
                          conn: psycopg.Connection | None = None) -> int | None:
    """ONE transaction: the title's hook (queued, its note "backfill (by
    ...)") and ONE arsenal_title_hook job, as db/062's trigger would have
    written them. None (and nothing written) when the title already has a
    hook: once per title still holds."""
    with _brief_conn(conn) as c, c.transaction():
        row = c.execute(
            "INSERT INTO arsenal_title_hooks (title_id, watch_status_id, note) VALUES (%s, %s, %s) "
            "ON CONFLICT (title_id) DO NOTHING RETURNING id",
            (title_id, watch_status_id, f"backfill ({by})"[:500])).fetchone()
        if row is None:
            return None
        hook_id = int(row[0])
        c.execute("INSERT INTO job_queue (kind, payload) VALUES (%s, %s)",
                  (ARSENAL_TITLE_HOOK_KIND, Jsonb({"hook_id": hook_id, "title_id": title_id, "backfill": by[:200]})))
    return hook_id


def arsenal_title_hook_fail(hook_id: int, note: str, *, ai_usage_id: int | None = None, rerun_by: str | None = None,
                            conn: psycopg.Connection | None = None) -> None:
    """The hook's one move to failed (the model refused, or no card passed)."""
    with _brief_conn(conn) as c, c.transaction():
        _hook_rerun(c, hook_id, rerun_by)
        c.execute(HOOK_SETTLE_SQL, {"status": "failed", "ref_ids": [], "word_id": None, "usage": ai_usage_id,
                                    "note": note, "id": hook_id})


#: STRANDED HOOKS (arsenal/hook.py sweep_job): real hooks whose job failed
#: for good: still queued, or drafted with a card or the word still pending,
#: or a checked card with no outcome check on record; with no
#: arsenal_title_hook job queued or running for them, written more than
#: `min_age_h` hours ago. Oldest first. tests_live runs this exact text.
ARSENAL_STRANDED_HOOKS_SQL: Final = """
    SELECT h.id
      FROM arsenal_title_hooks h
     WHERE NOT h.is_test
       AND (h.status = 'queued'
            OR (h.status = 'drafted'
                AND (EXISTS (SELECT 1 FROM arsenal_refs r
                              WHERE r.id = ANY (h.ref_ids)
                                AND (r.verification = 'pending'
                                     OR (r.verification IN ('verified', 'corrected')
                                         AND NOT EXISTS (SELECT 1 FROM arsenal_outcome_checks oc
                                                          WHERE oc.ref_id = r.id))))
                     OR EXISTS (SELECT 1 FROM arsenal_words w WHERE w.id = h.word_id AND w.verification = 'pending'))))
       AND NOT EXISTS (SELECT 1 FROM job_queue q
                        WHERE q.kind = 'arsenal_title_hook' AND q.payload ->> 'hook_id' = h.id::text
                          AND q.status IN ('queued', 'running'))
       AND h.created_at < now() - make_interval(hours => %(min_age_h)s)
     ORDER BY h.created_at, h.id
     LIMIT %(limit)s
"""


def arsenal_stranded_title_hooks(limit: int, min_age_h: int, *, conn: psycopg.Connection | None = None) -> list[int]:
    with _brief_conn(conn) as c:
        return [int(r[0]) for r in c.execute(ARSENAL_STRANDED_HOOKS_SQL,
                                             {"limit": limit, "min_age_h": min_age_h}).fetchall()]


def arsenal_unembedded(*, conn: psycopg.Connection | None = None) -> list[tuple[int, str, str]]:
    """(id, title, source_work) of real references with no embedding yet
    (the seeds, at first): embedded once so the near-duplicate check sees them."""
    with _brief_conn(conn) as c:
        return [(int(r[0]), r[1], r[2]) for r in c.execute(
            "SELECT id, title, source_work FROM arsenal_refs WHERE NOT is_test AND embedding IS NULL "
            "AND status <> 'rejected' ORDER BY id LIMIT 200").fetchall()]


def arsenal_set_embedding(ref_id: int, vector: Sequence[float], *, conn: psycopg.Connection | None = None) -> None:
    with _brief_conn(conn) as c:
        c.execute("UPDATE arsenal_refs SET embedding = %s::extensions.halfvec WHERE id = %s AND embedding IS NULL",
                  (_vec_text(vector), ref_id))


@dataclass(frozen=True)
class ArsenalRefToVerify:
    id: int
    category: str
    title: str
    origin: str
    source_work: str
    quote: str | None
    quote_by: str | None
    source_kind: str
    source_page: str | None
    verification: str
    pool_run_id: int | None
    #: What the outcome check reads (owner, 2026-10-16).
    meaning: str = ""
    deploy_line: str = ""


def arsenal_ref_to_verify(ref_id: int, *, conn: psycopg.Connection | None = None) -> ArsenalRefToVerify | None:
    with _brief_conn(conn) as c:
        r = c.execute(
            "SELECT id, category, title, origin, source_work, quote, quote_by, source_kind, source_page, "
            "verification, pool_run_id, meaning, deploy_line FROM arsenal_refs WHERE id = %s", (ref_id,)).fetchone()
    return None if r is None else ArsenalRefToVerify(int(r[0]), r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9],
                                                     None if r[10] is None else int(r[10]), r[11], r[12])


@dataclass(frozen=True)
class ArsenalWordToVerify:
    id: int
    lemma: str
    verification: str
    pool_run_id: int | None


def arsenal_word_to_verify(word_id: int, *, conn: psycopg.Connection | None = None) -> ArsenalWordToVerify | None:
    with _brief_conn(conn) as c:
        r = c.execute("SELECT id, lemma, verification, pool_run_id FROM arsenal_words WHERE id = %s",
                      (word_id,)).fetchone()
    return None if r is None else ArsenalWordToVerify(int(r[0]), r[1], r[2], None if r[3] is None else int(r[3]))


def arsenal_settle_ref(ref_id: int, *, verification: str, note: str | None, source_url: str | None,
                       origin: str | None = None, source_work: str | None = None, drop_quote: bool = False,
                       meaning: str | None = None, deploy_line: str | None = None,
                       conn: psycopg.Connection | None = None) -> bool:
    """Settle a pending reference once (db/054's guard refuses a second time):
    the verdict, its note, the fetched page's URL, and any corrected wording
    (an outcome-conflict reframe rewrites meaning and deploy_line). False
    when it was not pending (already settled by another run)."""
    with _brief_conn(conn) as c:
        row = c.execute(
            """
            UPDATE arsenal_refs
               SET verification = %s, verification_note = %s, source_url = coalesce(%s, source_url),
                   origin = coalesce(%s, origin), source_work = coalesce(%s, source_work),
                   meaning = coalesce(%s, meaning), deploy_line = coalesce(%s, deploy_line),
                   quote = CASE WHEN %s THEN NULL ELSE quote END,
                   quote_by = CASE WHEN %s THEN NULL ELSE quote_by END
             WHERE id = %s AND verification = 'pending'
            RETURNING id
            """,
            (verification, note[:500] if note else None, source_url, origin, source_work, meaning, deploy_line,
             drop_quote, drop_quote, ref_id)).fetchone()
    return row is not None


def arsenal_settle_word(word_id: int, *, verification: str, note: str | None, pronunciation: str | None,
                        etymology: str | None, etymology_url: str | None,
                        conn: psycopg.Connection | None = None) -> bool:
    with _brief_conn(conn) as c:
        row = c.execute(
            """
            UPDATE arsenal_words
               SET verification = %s, verification_note = %s, pronunciation = coalesce(%s, pronunciation),
                   etymology = coalesce(%s, etymology), etymology_url = coalesce(%s, etymology_url)
             WHERE id = %s AND verification = 'pending'
            RETURNING id
            """,
            (verification, note[:500] if note else None, pronunciation, etymology, etymology_url, word_id)).fetchone()
    return row is not None


def arsenal_reverify_ref(ref_id: int, *, verification: str, note: str | None, by: str,
                         source_url: str | None = None, origin: str | None = None, source_work: str | None = None,
                         meaning: str | None = None, deploy_line: str | None = None, drop_quote: bool = False,
                         conn: psycopg.Connection | None = None) -> int:
    """db/055's ONE re-verification of an unverified pool reference, through
    the worker-only arsenal_reverify_ref(): the new verdict and the record in
    arsenal_reverifications (append-only), one transaction. The database
    refuses anything else (already re-verified once, not unverified, not in
    the pool). Returns the record's id."""
    with _brief_conn(conn) as c:
        return int(c.execute(
            "SELECT arsenal_reverify_ref(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (ref_id, verification, note[:500] if note else None, by, source_url, origin, source_work, meaning,
             deploy_line, drop_quote)).fetchone()[0])


def arsenal_close_run_if_settled(run_id: int, *, conn: psycopg.Connection | None = None) -> bool:
    """Once a run's last pending item settles, write its 'verified' row with
    the counts (once). True when this call wrote it."""
    with _brief_conn(conn) as c, c.transaction():
        # One closer at a time per run (two verify jobs can finish together).
        c.execute("SELECT pg_advisory_xact_lock(hashtext('arsenal_run'), %s::int)", (run_id % 2_000_000_000,))
        row = c.execute(
            """
            WITH items AS (
                SELECT verification, status FROM arsenal_refs WHERE pool_run_id = %(run)s
                UNION ALL
                SELECT verification, status FROM arsenal_words WHERE pool_run_id = %(run)s
            )
            SELECT (SELECT kind FROM arsenal_pool_runs WHERE id = %(run)s),
                   count(*) FILTER (WHERE verification = 'pending'),
                   count(*) FILTER (WHERE verification = 'verified'),
                   count(*) FILTER (WHERE verification = 'corrected'),
                   count(*) FILTER (WHERE verification = 'unverified'),
                   count(*) FILTER (WHERE status = 'rejected'),
                   EXISTS (SELECT 1 FROM arsenal_pool_runs WHERE run_id = %(run)s AND status = 'verified'),
                   count(*)
              FROM items
            """, {"run": run_id}).fetchone()
        kind, pending, verified, corrected, unverified, rejected, closed, total = row
        if kind is None or closed or pending or not total:
            return False
        arsenal_log_run(kind, "verified", run_id=run_id, verified=int(verified), corrected=int(corrected),
                        unverified=int(unverified), rejected=int(rejected), conn=c)
        return True


#: Pending real items older than `hours` with no verify job queued or
#: running: the pool job queues them again.
ARSENAL_STALE_PENDING_SQL: Final = """
    SELECT 'ref', r.id FROM arsenal_refs r
     WHERE NOT r.is_test AND r.verification = 'pending' AND r.status IN ('pool', 'seed')
       AND r.created_at < now() - make_interval(hours => %(hours)s)
       AND NOT EXISTS (SELECT 1 FROM job_queue q WHERE q.kind = 'arsenal_verify' AND q.status IN ('queued', 'running')
                         AND q.payload ->> 'ref_id' = r.id::text)
    UNION ALL
    SELECT 'word', w.id FROM arsenal_words w
     WHERE NOT w.is_test AND w.verification = 'pending' AND w.status = 'pool'
       AND w.created_at < now() - make_interval(hours => %(hours)s)
       AND NOT EXISTS (SELECT 1 FROM job_queue q WHERE q.kind = 'arsenal_verify' AND q.status IN ('queued', 'running')
                         AND q.payload ->> 'word_id' = w.id::text)
     ORDER BY 1, 2
     LIMIT 200
"""


def arsenal_stale_pending(hours: int = 24, *, conn: psycopg.Connection | None = None) -> list[tuple[str, int]]:
    with _brief_conn(conn) as c:
        return [(r[0], int(r[1])) for r in c.execute(ARSENAL_STALE_PENDING_SQL, {"hours": hours}).fetchall()]


def arsenal_queue_verify(target: str, item_id: int, *, conn: psycopg.Connection | None = None) -> int:
    """One arsenal_verify job ({'ref_id': n} or {'word_id': n}), due now."""
    if target not in ("ref", "word"):
        raise LedgerError(f"arsenal_queue_verify: target is 'ref' or 'word', got {target!r}")
    return queue_enqueue(ARSENAL_VERIFY_KIND, {f"{target}_id": int(item_id)}, datetime.now(timezone.utc), conn=conn)


def arsenal_drop_on(day: date, *, conn: psycopg.Connection | None = None) -> int | None:
    """The real drop for `day`, if there is one."""
    with _brief_conn(conn) as c:
        row = c.execute("SELECT id FROM arsenal_drops WHERE drop_date = %s AND NOT is_test", (day,)).fetchone()
    return None if row is None else int(row[0])


def arsenal_pick_drop(day: date, *, topped_up: bool = False, conn: psycopg.Connection | None = None) -> int:
    """db/054 arsenal_pick_drop for a real drop: the drop's id (the existing
    one when `day` already has a drop). Raises when the pool is short."""
    with _brief_conn(conn) as c:
        return int(c.execute("SELECT arsenal_pick_drop(%s, false, %s)", (day, topped_up)).fetchone()[0])


def arsenal_owner_today(*, conn: psycopg.Connection | None = None) -> date:
    with _brief_conn(conn) as c:
        return c.execute("SELECT owner_today()").fetchone()[0]


@dataclass(frozen=True)
class ArsenalCheck:
    repeated_refs: int
    repeated_words: int
    seeds_dropped: int
    refs_by_verification: dict[str, int]
    words_by_verification: dict[str, int]
    today: date
    today_drop: tuple[int, tuple[int, ...], int] | None


def arsenal_check(*, conn: psycopg.Connection | None = None) -> ArsenalCheck:
    """scripts/arsenal_check.py: the invariants as counts (real rows only)."""
    with _brief_conn(conn) as c:
        rep_refs, rep_words, seeds = c.execute(
            """
            SELECT (SELECT count(*) FROM (SELECT x FROM arsenal_drops d CROSS JOIN LATERAL unnest(d.ref_ids) x
                                           WHERE NOT d.is_test GROUP BY x HAVING count(*) > 1) t),
                   (SELECT count(*) FROM (SELECT word_id FROM arsenal_drops WHERE NOT is_test
                                           GROUP BY word_id HAVING count(*) > 1) t),
                   (SELECT count(*) FROM arsenal_drops d CROSS JOIN LATERAL unnest(d.ref_ids) x
                      JOIN arsenal_refs r ON r.id = x WHERE r.origin_kind = 'seed')
            """).fetchone()
        refs = {r[0]: int(r[1]) for r in c.execute(
            "SELECT verification, count(*) FROM arsenal_refs WHERE NOT is_test GROUP BY 1 ORDER BY 1").fetchall()}
        words = {r[0]: int(r[1]) for r in c.execute(
            "SELECT verification, count(*) FROM arsenal_words WHERE NOT is_test GROUP BY 1 ORDER BY 1").fetchall()}
        today = c.execute("SELECT owner_today()").fetchone()[0]
        d = c.execute("SELECT id, ref_ids, word_id FROM arsenal_drops WHERE drop_date = %s AND NOT is_test",
                      (today,)).fetchone()
    drop = None if d is None else (int(d[0]), tuple(int(x) for x in d[1]), int(d[2]))
    return ArsenalCheck(int(rep_refs), int(rep_words), int(seeds), refs, words, today, drop)


@contextmanager
def arsenal_collect_lock(run_id: int) -> Iterator[bool]:
    """A session advisory lock on one run, across processes (the worker's
    collect job and scripts/arsenal_pool --now): only the holder reads the
    batch, so its usage is recorded once. Yields False when another holds it."""
    key = run_id % 2_000_000_000
    with _pool().connection() as c:
        got = bool(c.execute("SELECT pg_try_advisory_lock(hashtext('arsenal_collect'), %s::int)",
                             (key,)).fetchone()[0])
        c.commit()  # never idle in a transaction while the batch is read
        try:
            yield got
        finally:
            if got:
                c.execute("SELECT pg_advisory_unlock(hashtext('arsenal_collect'), %s::int)", (key,))
                c.commit()


def arsenal_ai_cost_since(since: datetime, *, conn: psycopg.Connection | None = None) -> dict[str, Decimal]:
    """purpose -> cost of the Arsenal's ai_usage rows since `since` (scripts)."""
    with _brief_conn(conn) as c:
        return {r[0]: Decimal(r[1]) for r in c.execute(
            "SELECT purpose, sum(cost_usd) FROM ai_usage WHERE purpose LIKE 'arsenal%%' AND created_at >= %s "
            "GROUP BY 1 ORDER BY 1", (since,)).fetchall()}


@dataclass(frozen=True)
class ArsenalDropCard:
    slot: int
    title: str
    category: str
    room: str
    verification: str


@dataclass(frozen=True)
class ArsenalDropDetails:
    drop_id: int
    day: date
    topped_up: bool
    cards: tuple[ArsenalDropCard, ...]
    word: str
    word_verification: str


def arsenal_drop_details(drop_id: int, *, conn: psycopg.Connection | None = None) -> ArsenalDropDetails | None:
    with _brief_conn(conn) as c:
        d = c.execute(
            "SELECT d.id, d.drop_date, d.topped_up, w.lemma, w.verification FROM arsenal_drops d "
            "JOIN arsenal_words w ON w.id = d.word_id WHERE d.id = %s", (drop_id,)).fetchone()
        if d is None:
            return None
        rows = c.execute(
            "SELECT s.ord, r.title, r.category, r.room, r.verification FROM arsenal_drops d "
            "CROSS JOIN LATERAL unnest(d.ref_ids) WITH ORDINALITY AS s(ref_id, ord) "
            "JOIN arsenal_refs r ON r.id = s.ref_id WHERE d.id = %s ORDER BY s.ord", (drop_id,)).fetchall()
    return ArsenalDropDetails(int(d[0]), d[1], bool(d[2]),
                              tuple(ArsenalDropCard(int(r[0]), r[1], r[2], r[3], r[4]) for r in rows), d[3], d[4])


#: The nearest real reference to a candidate, by the same rule as db/054's
#: arsenal_near_dup (seeds, dropped, and pool rows not retired as unverified
#: or rejected). The vector goes in; a key and a cosine come back, never a
#: vector. tests_live runs this exact text against arsenal_near_dup.
ARSENAL_NEAREST_SQL: Final = """
    SELECT r.canonical_key, 1 - extensions.cosine_distance(r.embedding, %(v)s::extensions.halfvec) AS cosine
      FROM arsenal_refs r
     WHERE NOT r.is_test
       AND r.embedding IS NOT NULL
       AND r.status <> 'rejected'
       AND NOT (r.status = 'pool' AND r.verification = 'unverified')
     ORDER BY 2 DESC, r.id
     LIMIT 1
"""


def arsenal_nearest(vector: Sequence[float], *, conn: psycopg.Connection | None = None) -> tuple[str, float] | None:
    """(canonical_key, cosine) of the nearest real reference; None when none is embedded."""
    with _brief_conn(conn) as c:
        row = c.execute(ARSENAL_NEAREST_SQL, {"v": _vec_text(vector)}).fetchone()
    return None if row is None else (row[0], float(row[1]))


def arsenal_run_rows(run_id: int, *, conn: psycopg.Connection | None = None) -> list[dict[str, Any]]:
    """Every arsenal_pool_runs row of one run (its 'submitted' row first)."""
    cols = ("id", "status", "batch_id", "model", "refs_requested", "words_requested", "inserted_refs",
            "inserted_words", "skipped_dup", "skipped_invalid", "verified", "corrected", "unverified", "rejected",
            "cost_usd", "note")
    with _brief_conn(conn) as c:
        rows = c.execute(f"SELECT {', '.join(cols)} FROM arsenal_pool_runs WHERE id = %s OR run_id = %s ORDER BY id",
                         (run_id, run_id)).fetchall()
    return [dict(zip(cols, r)) for r in rows]


# ---------------------------------------------------------------------------
# Sports data layer (db/065; sports/, docs/sports_data.md). sports_leagues is
# the registry the worker reads each schedule run; sports_events is upserted
# by (league, espn_id), written only when a stored column would change (the
# worker also skips rows whose content_hash its cache already holds). A writer
# touches only rows of its own kind (the worker real rows, tests_live its
# e2e- test rows), and never kalshi_event_ticker (Phase 2's). A stored score
# is never cleared: a golf round past play keeps its last standings.
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class SportsLeagueRow:
    code: str
    espn_path: str
    espn_params: dict[str, str]
    fetch_mode: str
    kind: str
    owner_five: bool
    sort: int
    # db/066: the schedule pull's horizon and the league's Kalshi mapping.
    sport: str = ""
    days_ahead: int = 7
    kalshi_series: str | None = None
    kalshi_map: str = "off"


SPORTS_LEAGUES_SQL: Final = """
    SELECT code, espn_path, espn_params, fetch_mode, kind, owner_five, sort,
           sport, days_ahead, kalshi_series, kalshi_map
      FROM sports_leagues WHERE active ORDER BY sort, code
"""

#: tests_live/test_sports_events_sql.py runs this exact text.
SPORTS_EVENTS_UPSERT_SQL: Final = """
    INSERT INTO sports_events (league, kind, espn_id, parent_espn_id, event_name, session, starts_at, time_tbd,
                               home, away, participants, broadcast, national_tv, venue, status, espn_status,
                               status_detail, period, clock, score, neutral_site, content_hash, is_test)
    SELECT r.league, r.kind, r.espn_id, r.parent_espn_id, r.event_name, r.session, r.starts_at, r.time_tbd,
           r.home, r.away, r.participants, coalesce(r.broadcast, '{}'), r.national_tv, r.venue, r.status,
           r.espn_status, r.status_detail, r.period, r.clock, r.score, r.neutral_site, r.content_hash, %(is_test)s
      FROM jsonb_to_recordset(%(rows)s) AS r (
               league text, kind text, espn_id text, parent_espn_id text, event_name text, session text,
               starts_at timestamptz, time_tbd boolean, home text, away text, participants jsonb,
               broadcast text[], national_tv boolean, venue text, status text, espn_status text,
               status_detail text, period integer, clock text, score jsonb, neutral_site boolean,
               content_hash text)
    ON CONFLICT (league, espn_id) DO UPDATE SET
        kind = EXCLUDED.kind, parent_espn_id = EXCLUDED.parent_espn_id, event_name = EXCLUDED.event_name,
        session = EXCLUDED.session, starts_at = EXCLUDED.starts_at, time_tbd = EXCLUDED.time_tbd,
        home = EXCLUDED.home, away = EXCLUDED.away, participants = EXCLUDED.participants,
        broadcast = EXCLUDED.broadcast, national_tv = EXCLUDED.national_tv, venue = EXCLUDED.venue,
        status = EXCLUDED.status, espn_status = EXCLUDED.espn_status, status_detail = EXCLUDED.status_detail,
        period = EXCLUDED.period, clock = EXCLUDED.clock,
        score = coalesce(EXCLUDED.score, sports_events.score), neutral_site = EXCLUDED.neutral_site,
        content_hash = EXCLUDED.content_hash, updated_at = now()
     WHERE sports_events.is_test = %(is_test)s
       -- Written only if a stored column would change: every column the SET
       -- writes, with the score as the SET would leave it. (A hash alone
       -- would rewrite a golf round whose sent score is NULL but kept.)
       AND (sports_events.kind, sports_events.parent_espn_id, sports_events.event_name, sports_events.session,
            sports_events.starts_at, sports_events.time_tbd, sports_events.home, sports_events.away,
            sports_events.participants, sports_events.broadcast, sports_events.national_tv, sports_events.venue,
            sports_events.status, sports_events.espn_status, sports_events.status_detail, sports_events.period,
            sports_events.clock, sports_events.score, sports_events.neutral_site)
           IS DISTINCT FROM
           (EXCLUDED.kind, EXCLUDED.parent_espn_id, EXCLUDED.event_name, EXCLUDED.session,
            EXCLUDED.starts_at, EXCLUDED.time_tbd, EXCLUDED.home, EXCLUDED.away,
            EXCLUDED.participants, EXCLUDED.broadcast, EXCLUDED.national_tv, EXCLUDED.venue,
            EXCLUDED.status, EXCLUDED.espn_status, EXCLUDED.status_detail, EXCLUDED.period,
            EXCLUDED.clock, coalesce(EXCLUDED.score, sports_events.score), EXCLUDED.neutral_site)
    RETURNING (xmax = 0) AS inserted
"""


@dataclass(frozen=True)
class SportsUpsert:
    inserted: int
    updated: int

    @property
    def written(self) -> int:
        return self.inserted + self.updated


def sports_leagues(*, conn: psycopg.Connection | None = None) -> list[SportsLeagueRow]:
    with _brief_conn(conn) as c:
        rows = c.execute(SPORTS_LEAGUES_SQL).fetchall()
    return [SportsLeagueRow(code, path, {str(k): str(v) for k, v in (params or {}).items()}, mode, kind,
                            bool(five), int(sort), sport, int(days), series, kmap)
            for code, path, params, mode, kind, five, sort, sport, days, series, kmap in rows]


def sports_events_upsert(rows: Sequence[Mapping[str, Any]], *, is_test: bool = False,
                         conn: psycopg.Connection | None = None) -> SportsUpsert:
    """Insert or refresh `rows` (sports/espn.SportsEvent.row() plus its
    content_hash) in ONE statement. A row whose stored hash is equal is not
    written; only the inserted/updated flags come back."""
    if not rows:
        return SportsUpsert(0, 0)
    with _brief_conn(conn) as c, c.transaction():
        flags = [r[0] for r in c.execute(SPORTS_EVENTS_UPSERT_SQL,
                                         {"rows": Jsonb(list(rows)), "is_test": is_test}).fetchall()]
    inserted = sum(1 for f in flags if f)
    return SportsUpsert(inserted, len(flags) - inserted)


# ---------------------------------------------------------------------------
# Kalshi mapping (db/066; sports/kalshi_map.py, docs/kalshi_mapping.md). The
# job reads the events inside its window (narrow columns: no names, no
# reasons) and the alias exceptions; it writes the link columns only, in one
# statement per kind of write, each touching only a row whose stored link
# columns would change. A linked row is never relinked or unlinked: the
# write skips it here, and sports_events_link_guard (db/066) refuses it in
# the database whatever the writer.
# ---------------------------------------------------------------------------

SPORTS_TEAM_ALIASES_SQL: Final = "SELECT league, espn_code, kalshi_code FROM sports_team_aliases"

#: Every row of a mapped league starting since %(since)s that is not out of
#: scope: unlinked rows to decide, linked rows for the no-relink check and so
#: no second row can take a linked event. Narrow: the two ESPN team codes,
#: or the two names of a match or bout. tests_live runs this exact text.
#:
#: A time-TBD row (a golf round, most tennis) has no real start: starts_at is
#: ESPN's day start (midnight Eastern), so it is read until the END of that
#: day plus the window, one day later than a timed row. Without this a round
#: whose placeholder was over 6 h old at the first run was never read: WWT
#: R1 (row 206) stayed "Not checked yet" on Nov 5 (owner, Nov 5).
KALSHI_MAP_TBD_GRACE: Final = timedelta(days=1)
KALSHI_MAP_ROWS_SQL: Final = """
    SELECT id, league, kind, session, starts_at,
           participants->'home'->>'abbr', participants->'away'->>'abbr',
           CASE WHEN kind IN ('match', 'bout') AND jsonb_typeof(participants) = 'array'
                THEN (SELECT array_agg(p->>'name') FROM jsonb_array_elements(participants) p) END,
           link_state, kalshi_event_ticker, link_conflict
      FROM sports_events
     WHERE is_test = %(is_test)s AND league = ANY(%(leagues)s)
       AND starts_at >= %(since)s - %(tbd_grace)s::interval
       AND (starts_at >= %(since)s OR time_tbd)
       AND link_state IS DISTINCT FROM 'out_of_scope'
     ORDER BY league, starts_at, id
"""

#: The decided state of each unlinked row. Written only where a link column
#: would change, and never on a linked row. tests_live runs this exact text.
SPORTS_LINK_WRITE_SQL: Final = """
    UPDATE sports_events s
       SET link_state = r.link_state, link_reason = r.link_reason, link_method = r.link_method,
           kalshi_event_ticker = r.kalshi_event_ticker, home_away_swapped = r.home_away_swapped
      FROM jsonb_to_recordset(%(rows)s) AS r (id bigint, link_state text, link_reason text, link_method text,
                                              kalshi_event_ticker text, home_away_swapped boolean)
     WHERE s.id = r.id AND s.is_test = %(is_test)s AND s.kalshi_event_ticker IS NULL
       AND (s.link_state, s.link_reason, s.link_method, s.kalshi_event_ticker, s.home_away_swapped)
           IS DISTINCT FROM
           (r.link_state, r.link_reason, r.link_method, r.kalshi_event_ticker, r.home_away_swapped)
    RETURNING s.id, s.link_state
"""

#: A linked row's flag: a different unique candidate found later. The link
#: itself is untouched. tests_live runs this exact text.
SPORTS_LINK_CONFLICT_SQL: Final = """
    UPDATE sports_events s
       SET link_conflict = r.link_conflict
      FROM jsonb_to_recordset(%(rows)s) AS r (id bigint, link_conflict text)
     WHERE s.id = r.id AND s.is_test = %(is_test)s AND s.kalshi_event_ticker IS NOT NULL
       AND s.kalshi_event_ticker <> r.link_conflict
       AND s.link_conflict IS DISTINCT FROM r.link_conflict
    RETURNING s.id
"""


@dataclass(frozen=True)
class MapRow:
    id: int
    league: str
    kind: str
    session: str | None
    starts_at: datetime
    home_abbr: str | None
    away_abbr: str | None
    names: tuple[str, ...]
    link_state: str | None
    ticker: str | None
    link_conflict: str | None


def sports_team_aliases(*, conn: psycopg.Connection | None = None) -> dict[tuple[str, str], str]:
    """(league, ESPN code) -> Kalshi code: the exceptions; no entry = the same code."""
    with _brief_conn(conn) as c:
        return {(league, espn): kalshi for league, espn, kalshi in c.execute(SPORTS_TEAM_ALIASES_SQL).fetchall()}


def kalshi_map_rows(since: datetime, leagues: Sequence[str], *, is_test: bool = False,
                    conn: psycopg.Connection | None = None) -> list[MapRow]:
    if not leagues:
        return []
    with _brief_conn(conn) as c:
        rows = c.execute(KALSHI_MAP_ROWS_SQL, {"since": since, "leagues": list(leagues), "is_test": is_test,
                                               "tbd_grace": KALSHI_MAP_TBD_GRACE}).fetchall()
    return [MapRow(int(i), league, kind, session, starts, home, away, tuple(n for n in (names or ()) if n),
                   state, ticker, conflict)
            for i, league, kind, session, starts, home, away, names, state, ticker, conflict in rows]


def sports_link_write(rows: Sequence[Mapping[str, Any]], *, is_test: bool = False,
                      conn: psycopg.Connection | None = None) -> list[tuple[int, str]]:
    """Write each row's decided link state (one statement). Returns (id,
    state) for every row actually written; an unchanged row is not."""
    if not rows:
        return []
    with _brief_conn(conn) as c, c.transaction():
        return [(int(i), s) for i, s in c.execute(SPORTS_LINK_WRITE_SQL,
                                                   {"rows": Jsonb(list(rows)), "is_test": is_test}).fetchall()]


def sports_link_conflicts(rows: Sequence[Mapping[str, Any]], *, is_test: bool = False,
                          conn: psycopg.Connection | None = None) -> list[int]:
    """Flag linked rows with a different unique candidate ({id, link_conflict})."""
    if not rows:
        return []
    with _brief_conn(conn) as c, c.transaction():
        return [int(r[0]) for r in c.execute(SPORTS_LINK_CONFLICT_SQL,
                                             {"rows": Jsonb(list(rows)), "is_test": is_test}).fetchall()]


@dataclass(frozen=True)
class EventLink:
    id: int
    league: str
    event_name: str
    starts_at: datetime
    link_state: str | None
    link_method: str | None
    ticker: str | None
    link_conflict: str | None


SPORTS_EVENT_LINK_SQL: Final = """
    SELECT id, league, event_name, starts_at, link_state, link_method, kalshi_event_ticker, link_conflict
      FROM sports_events WHERE id = %(id)s
"""


def sports_event_link(event_id: int, *, conn: psycopg.Connection | None = None) -> EventLink | None:
    """One event's link, for the hand repair (scripts.sports_event_relink)."""
    with _brief_conn(conn) as c:
        row = c.execute(SPORTS_EVENT_LINK_SQL, {"id": event_id}).fetchone()
    return None if row is None else EventLink(int(row[0]), *row[1:])


def sports_event_relink(event_id: int, new_ticker: str | None, reason: str, *, swapped: bool | None = None,
                        conn: psycopg.Connection | None = None) -> int:
    """db/066 sports_event_relink: HAND USE ONLY (scripts.sports_event_relink;
    nothing in the worker calls it). Logs the repair in the append-only
    sports_event_relinks, then relinks the event to `new_ticker` (method
    'manual') or, with None, unlinks it for good (out_of_scope). Returns the
    log row's id; the database refuses anything else."""
    with _brief_conn(conn) as c, c.transaction():
        return int(c.execute("SELECT sports_event_relink(%s, %s, %s, %s)",
                             (event_id, new_ticker, reason, swapped)).fetchone()[0])

# ---------------------------------------------------------------------------
# The Kalshi board (db/071; sports/kalshi_board.py, docs/kalshi_board.md). A
# current, pruned board of APP tables: the worker upserts in place through
# db/071's writer functions (each writes only a row whose stored columns would
# change, and returns the count; nothing else comes back), so the job reads
# nothing from the database. Never the kalshi_markets archive.
# ---------------------------------------------------------------------------

#: tests_live runs these exact texts.
KALSHI_BOARD_SERIES_UPSERT_SQL: Final = "SELECT kalshi_board_series_upsert(%(rows)s, %(is_test)s)"
KALSHI_BOARD_EVENTS_UPSERT_SQL: Final = "SELECT kalshi_board_events_upsert(%(rows)s, %(at)s, %(is_test)s)"
KALSHI_BOARD_MARKETS_UPSERT_SQL: Final = "SELECT kalshi_board_markets_upsert(%(rows)s, %(at)s, %(is_test)s)"
KALSHI_BOARD_TOUCH_SQL: Final = "SELECT kalshi_board_touch(%(events)s, %(series)s, %(at)s, %(is_test)s)"
KALSHI_BOARD_SWEEP_SQL: Final = "SELECT kalshi_board_sweep(%(events)s, %(markets)s, %(is_test)s)"
KALSHI_BOARD_LINK_SQL: Final = "SELECT kalshi_board_link(%(is_test)s)"
KALSHI_BOARD_PRUNE_SQL: Final = "SELECT kalshi_board_prune(%(is_test)s)"


def _board_count(sql: str, params: Mapping[str, Any], conn: psycopg.Connection | None) -> int:
    with _brief_conn(conn) as c, c.transaction():
        return int(c.execute(sql, params).fetchone()[0])


def kalshi_board_series_upsert(rows: Sequence[Mapping[str, Any]], *, is_test: bool = False,
                               conn: psycopg.Connection | None = None) -> int:
    if not rows:
        return 0
    return _board_count(KALSHI_BOARD_SERIES_UPSERT_SQL, {"rows": Jsonb(list(rows)), "is_test": is_test}, conn)


def kalshi_board_events_upsert(rows: Sequence[Mapping[str, Any]], at: datetime, *, is_test: bool = False,
                               conn: psycopg.Connection | None = None) -> int:
    if not rows:
        return 0
    return _board_count(KALSHI_BOARD_EVENTS_UPSERT_SQL, {"rows": Jsonb(list(rows)), "at": at, "is_test": is_test},
                        conn)


def kalshi_board_markets_upsert(rows: Sequence[Mapping[str, Any]], at: datetime, *, is_test: bool = False,
                                conn: psycopg.Connection | None = None) -> int:
    if not rows:
        return 0
    return _board_count(KALSHI_BOARD_MARKETS_UPSERT_SQL, {"rows": Jsonb(list(rows)), "at": at, "is_test": is_test},
                        conn)


def kalshi_board_touch(events: Sequence[str], series: Sequence[str], at: datetime, *, is_test: bool = False,
                       conn: psycopg.Connection | None = None) -> None:
    """Stamp fetched_at / checked_at on what the pull asked for."""
    if not events and not series:
        return
    with _brief_conn(conn) as c, c.transaction():
        c.execute(KALSHI_BOARD_TOUCH_SQL, {"events": list(events), "series": list(series), "at": at,
                                           "is_test": is_test})


def kalshi_board_sweep(events: Sequence[str], markets: Sequence[str], *, is_test: bool = False,
                       conn: psycopg.Connection | None = None) -> int:
    """Delete markets of `events` that are not in `markets` (Kalshi no longer
    lists them open). Returns the count."""
    if not events:
        return 0
    return _board_count(KALSHI_BOARD_SWEEP_SQL, {"events": list(events), "markets": list(markets),
                                                 "is_test": is_test}, conn)


def kalshi_board_link(*, is_test: bool = False, conn: psycopg.Connection | None = None) -> int:
    return _board_count(KALSHI_BOARD_LINK_SQL, {"is_test": is_test}, conn)


def kalshi_board_prune(*, is_test: bool = False, conn: psycopg.Connection | None = None) -> dict[str, int]:
    """The pre-game prune (db/071): {'events', 'markets', 'series'} deleted."""
    with _brief_conn(conn) as c, c.transaction():
        out = c.execute(KALSHI_BOARD_PRUNE_SQL, {"is_test": is_test}).fetchone()[0]
    return {str(k): int(v) for k, v in (out or {}).items()}

# ---------------------------------------------------------------- consensus
# The consensus engine (db/073; consensus/, docs/consensus.md). The pricing
# itself is SQL's (leg_consensus_for); the worker reads the games and markets
# it can match, and writes the outside-line rows, the book lines and the
# Odds API call log.

ODDS_API_CALL_INSERT_SQL: Final = """
    INSERT INTO odds_api_calls (endpoint, sport, event_id, markets, regions, status, cost, used, remaining, bytes,
                                is_test)
    VALUES (%(endpoint)s, %(sport)s, %(event_id)s, %(markets)s, %(regions)s, %(status)s, %(cost)s, %(used)s,
            %(remaining)s, %(bytes)s, %(is_test)s)
"""
ODDS_API_USAGE_SQL: Final = "SELECT odds_api_usage()"

#: Board games linked to sports_events, starting in (now, until), of the
#: leagues the consensus prices. One row per sports event (its games' tickers
#: aggregated: a game's events share one).
CONSENSUS_GAMES_SQL: Final = """
    SELECT s.id, s.league, s.espn_id, s.starts_at, s.home, s.away,
           s.participants -> 'home' ->> 'abbr', s.participants -> 'away' ->> 'abbr',
           array_agg(DISTINCT e.game_ticker)
      FROM kalshi_board_events e
      JOIN sports_events s ON s.id = e.sports_event_id
     WHERE NOT e.is_test AND NOT s.is_test AND s.kind = 'game'
       AND s.starts_at > now() AND s.starts_at < %(until)s
       AND s.league = ANY(%(leagues)s)
     GROUP BY s.id
"""
#: The binary markets of the named series for those games.
CONSENSUS_MARKETS_SQL: Final = """
    SELECT b.market_ticker, b.event_ticker, e.series_ticker, e.sports_event_id, b.subject, b.line
      FROM kalshi_board b
      JOIN kalshi_board_events e ON e.event_ticker = b.event_ticker
     WHERE NOT b.is_test AND b.payout = 'binary'
       AND e.sports_event_id = ANY(%(games)s) AND e.series_ticker = ANY(%(series)s)
"""
LEG_CONSENSUS_UPSERT_SQL: Final = "SELECT leg_consensus_upsert(%(rows)s, %(at)s, %(is_test)s)"
LEG_CONSENSUS_SWEEP_SQL: Final = "SELECT leg_consensus_sweep(%(games)s, %(keep)s, %(is_test)s)"
#: The stored rows of the named games (ticker -> tier).
LEG_CONSENSUS_STORED_SQL: Final = """
    SELECT c.market_ticker, c.tier
      FROM leg_consensus c
      JOIN kalshi_board b ON b.market_ticker = c.market_ticker
      JOIN kalshi_board_events e ON e.event_ticker = b.event_ticker
     WHERE NOT b.is_test AND e.game_ticker = ANY(%(games)s)
"""
BOOK_LINES_APPEND_SQL: Final = "SELECT book_lines_append(%(rows)s, %(is_test)s)"
BOOK_LINES_PRUNE_SQL: Final = "SELECT book_lines_prune(%(is_test)s)"
#: The whole board's tiers by sport, for the run note: legs, claimed edges,
#: and kalshi-tier legs whose normalized mid shows a positive edge (an
#: artifact, never claimed; owner, Nov 9).
CONSENSUS_TIER_COUNTS_SQL: Final = """
    SELECT x.sport, x.tier, count(*),
           count(*) FILTER (WHERE x.edge_claimed),
           count(*) FILTER (WHERE x.tier = 'kalshi' AND greatest(coalesce(x.edge_yes, -1), coalesce(x.edge_no, -1)) > 0),
           -- An outside leg showing a positive edge on a stale price (db/074): shown, never claimed.
           count(*) FILTER (WHERE x.tier <> 'kalshi' AND (x.stale_kalshi OR x.stale_outside)
                              AND greatest(coalesce(x.edge_yes, -1), coalesce(x.edge_no, -1)) > 0)
      FROM leg_consensus_for(NULL) x
     WHERE NOT x.is_test AND x.starts_at > now()
     GROUP BY 1, 2
"""


def odds_api_call_record(row: Mapping[str, Any], *, is_test: bool = False,
                         conn: psycopg.Connection | None = None) -> None:
    with _brief_conn(conn) as c, c.transaction():
        c.execute(ODDS_API_CALL_INSERT_SQL, dict(row) | {"is_test": is_test})


def odds_api_usage(*, conn: psycopg.Connection | None = None) -> dict[str, Any]:
    with _brief_conn(conn) as c:
        return dict(c.execute(ODDS_API_USAGE_SQL).fetchone()[0] or {})


def consensus_games(until: datetime, leagues: Sequence[str], *,
                    conn: psycopg.Connection | None = None) -> list[tuple[Any, ...]]:
    with _brief_conn(conn) as c:
        return list(c.execute(CONSENSUS_GAMES_SQL, {"until": until, "leagues": list(leagues)}).fetchall())


def consensus_markets(games: Sequence[int], series: Sequence[str], *,
                      conn: psycopg.Connection | None = None) -> list[tuple[Any, ...]]:
    if not games or not series:
        return []
    with _brief_conn(conn) as c:
        return list(c.execute(CONSENSUS_MARKETS_SQL, {"games": list(games), "series": list(series)}).fetchall())


def leg_consensus_upsert(rows: Sequence[Mapping[str, Any]], at: datetime, *, is_test: bool = False,
                         conn: psycopg.Connection | None = None) -> int:
    if not rows:
        return 0
    return _board_count(LEG_CONSENSUS_UPSERT_SQL, {"rows": Jsonb(list(rows)), "at": at, "is_test": is_test}, conn)


def leg_consensus_sweep(games: Sequence[str], keep: Sequence[str], *, is_test: bool = False,
                        conn: psycopg.Connection | None = None) -> int:
    if not games:
        return 0
    return _board_count(LEG_CONSENSUS_SWEEP_SQL, {"games": list(games), "keep": list(keep), "is_test": is_test},
                        conn)


def leg_consensus_stored(games: Sequence[str], *, conn: psycopg.Connection | None = None) -> dict[str, str]:
    if not games:
        return {}
    with _brief_conn(conn) as c:
        return {t: tier for t, tier in c.execute(LEG_CONSENSUS_STORED_SQL, {"games": list(games)}).fetchall()}


def book_lines_append(rows: Sequence[Mapping[str, Any]], *, is_test: bool = False,
                      conn: psycopg.Connection | None = None) -> int:
    if not rows:
        return 0
    return _board_count(BOOK_LINES_APPEND_SQL, {"rows": Jsonb(list(rows)), "is_test": is_test}, conn)


def book_lines_prune(*, is_test: bool = False, conn: psycopg.Connection | None = None) -> int:
    return _board_count(BOOK_LINES_PRUNE_SQL, {"is_test": is_test}, conn)


def consensus_tier_counts(*, conn: psycopg.Connection | None = None) -> list[tuple[str, str, int, int, int, int]]:
    """(sport, tier, legs, claimed, kalshi-tier positive, stale positive)."""
    with _brief_conn(conn) as c:
        return [(s, t, int(n), int(cl), int(pos), int(st)) for s, t, n, cl, pos, st in
                c.execute(CONSENSUS_TIER_COUNTS_SQL).fetchall()]


#: Every team name the leagues' sports_events rows carry (the Odds API name
#: check: an unknown name is an ODDS_NAMES gap).
CONSENSUS_TEAM_NAMES_SQL: Final = """
    SELECT league, array_agg(DISTINCT n)
      FROM (SELECT league, home AS n FROM sports_events WHERE league = ANY(%(leagues)s) AND home IS NOT NULL
            UNION
            SELECT league, away FROM sports_events WHERE league = ANY(%(leagues)s) AND away IS NOT NULL) x
     GROUP BY league
"""


def consensus_team_names(leagues: Sequence[str], *, conn: psycopg.Connection | None = None) -> dict[str, frozenset[str]]:
    from sports.kalshi_map import fold
    with _brief_conn(conn) as c:
        return {lg: frozenset(fold(n) for n in names)
                for lg, names in c.execute(CONSENSUS_TEAM_NAMES_SQL, {"leagues": list(leagues)}).fetchall()}


# ---------------------------------------------------------------- combos
# Same-game combo pricing (db/076; consensus/combo_job.py, docs/correlation.md).
# The web inserts a combo_requests row (its trigger queues one price_combo
# job); the worker reads the legs' board rows and consensus here, prices them
# in Python (consensus/combo.py) and writes the quote and the settle in one
# transaction. The guards in db/076 refuse anything else.

PRICE_COMBO_KIND: Final = "price_combo"

COMBO_REQUEST_SQL: Final = "SELECT id, legs, status, is_test FROM combo_requests WHERE id = %(id)s"
#: The legs' board rows, their event's combo terms and their consensus
#: (leg_consensus_for over the legs' games: the one pricing implementation).
COMBO_LEGS_SQL: Final = """
    WITH g AS (
        SELECT array_agg(DISTINCT e.game_ticker) AS games
          FROM kalshi_board b
          JOIN kalshi_board_events e ON e.event_ticker = b.event_ticker
         WHERE b.market_ticker = ANY(%(tickers)s)
    )
    SELECT b.market_ticker, b.event_ticker, e.game_ticker, e.series_ticker, s.sport, s.league, b.market_kind,
           b.payout, b.subject, b.stat, b.line, b.label, b.team, coalesce(c.tier, 'kalshi'), c.p_consensus,
           c.yes_ask, c.no_ask, c.fee_yes, c.fee_no, coalesce(c.stale_kalshi OR c.stale_outside, false),
           e.mutually_exclusive, e.combo_eligible, e.combo_yes_only, e.combo_size_max, e.starts_at,
           coalesce(c.stale_kalshi, true), c.kalshi_at
      FROM kalshi_board b
      JOIN kalshi_board_events e ON e.event_ticker = b.event_ticker
      JOIN kalshi_series_board s ON s.series_ticker = e.series_ticker
      LEFT JOIN leg_consensus_for((SELECT games FROM g)) c ON c.market_ticker = b.market_ticker
     WHERE b.market_ticker = ANY(%(tickers)s)
"""
COMBO_QUOTE_INSERT_SQL: Final = """
    INSERT INTO combo_quotes (request_id, naive_p, fair_p, se, blocks, kalshi_naive_cost, combo_status,
                              combo_reason, rho_version, unmodeled_pairs, prior_pairs, compute_ms)
    VALUES (%(request_id)s, %(naive_p)s, %(fair_p)s, %(se)s, %(blocks)s, %(kalshi_naive_cost)s, %(combo_status)s,
            %(combo_reason)s, %(rho_version)s, %(unmodeled_pairs)s, %(prior_pairs)s, %(compute_ms)s)
"""
COMBO_ANSWER_SQL: Final = "UPDATE combo_requests SET status = 'answered' WHERE id = %(id)s AND status = 'queued'"
COMBO_SETTLE_SQL: Final = """
    UPDATE combo_requests SET status = %(status)s, reason = %(reason)s WHERE id = %(id)s AND status = 'queued'
"""
COMBO_PRUNE_SQL: Final = "SELECT combo_prune()"


@dataclass(frozen=True)
class ComboRequest:
    id: int
    legs: list[dict[str, str]]
    status: str
    is_test: bool


def combo_request(request_id: int, *, conn: psycopg.Connection | None = None) -> ComboRequest | None:
    with _brief_conn(conn) as c:
        row = c.execute(COMBO_REQUEST_SQL, {"id": request_id}).fetchone()
    return None if row is None else ComboRequest(int(row[0]), list(row[1]), row[2], bool(row[3]))


def combo_legs(tickers: Sequence[str], *, conn: psycopg.Connection | None = None) -> list[tuple[Any, ...]]:
    with _brief_conn(conn) as c:
        return list(c.execute(COMBO_LEGS_SQL, {"tickers": list(tickers)}).fetchall())


def combo_answer(request_id: int, quote: Mapping[str, Any], *, conn: psycopg.Connection | None = None) -> None:
    """The quote, then the request answered: one transaction (db/076's guard
    refuses an answer without its quote)."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(COMBO_QUOTE_INSERT_SQL, dict(quote) | {"request_id": request_id, "blocks": Jsonb(quote["blocks"])})
        if c.execute(COMBO_ANSWER_SQL, {"id": request_id}).rowcount != 1:
            raise RuntimeError(f"combo_requests {request_id}: not queued at answer")


def combo_settle(request_id: int, status: str, reason: str, *, conn: psycopg.Connection | None = None) -> bool:
    """refused or failed, with the reason; False when it was not queued."""
    with _brief_conn(conn) as c, c.transaction():
        return c.execute(COMBO_SETTLE_SQL, {"id": request_id, "status": status, "reason": reason[:500]}).rowcount == 1


def combo_prune(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c, c.transaction():
        return int(c.execute(COMBO_PRUNE_SQL).fetchone()[0])


#: Phase 4.2 (docs/preregistration_parlays.md §3): the slot's parlay
#: candidates, every binary market of a combo-eligible event whose game has not
#: started, with leg_consensus_for's tier and p and the event's combo flags.
#: Rule 1 runs again in Python on these rows (consensus/parlay_legs.universe);
#: the binary markets of not-eligible, not-started events come back as counts
#: per sport only (PARLAY_CUT_SQL), so the funnel starts from the whole board
#: without reading those rows.
PARLAY_CANDIDATES_SQL: Final = """
    WITH g AS (
        SELECT coalesce(array_agg(DISTINCT e.game_ticker), '{}'::text[]) AS games
          FROM kalshi_board_events e
         WHERE e.is_test = %(tests)s AND e.combo_eligible AND e.starts_at > now()
           AND (%(games)s::text[] IS NULL OR e.game_ticker = ANY(%(games)s::text[])))
    SELECT f.market_ticker, f.event_ticker, f.game_ticker, f.series_ticker, f.sport, f.league, f.starts_at,
           f.market_kind, f.stat, f.subject, b.team, f.line, f.tier, f.p_consensus, f.yes_bid, f.yes_ask,
           b.payout, e.combo_eligible, e.combo_yes_only, e.combo_size_max, e.mutually_exclusive, b.label,
           f.p_books, f.p_espn, f.stale_outside, e.game_title
      FROM g, leg_consensus_for(g.games) f
      JOIN kalshi_board_events e ON e.event_ticker = f.event_ticker
      JOIN kalshi_board b ON b.market_ticker = f.market_ticker
     WHERE f.is_test = %(tests)s AND e.combo_eligible AND e.starts_at > now()
     ORDER BY f.market_ticker
"""

PARLAY_CUT_SQL: Final = """
    SELECT s.sport, count(*)::int
      FROM kalshi_board b
      JOIN kalshi_board_events e ON e.event_ticker = b.event_ticker
      JOIN kalshi_series_board s ON s.series_ticker = e.series_ticker
     WHERE b.is_test = %(tests)s AND b.payout = 'binary' AND e.starts_at > now() AND NOT e.combo_eligible
     GROUP BY s.sport
"""

PARLAY_CANDIDATE_COLUMNS: Final = (
    "market_ticker", "event_ticker", "game_ticker", "series_ticker", "sport", "league", "starts_at",
    "market_kind", "stat", "subject", "team", "line", "tier", "p_yes", "yes_bid", "yes_ask",
    "payout", "combo_eligible", "combo_yes_only", "combo_size_max", "mutually_exclusive",
    # The Kalshi market title (the board's label): the leg in words for reasons
    # and cards (owner, Nov 20). The ticker stays the key.
    "label",
    # The outside inputs, so the slot recomputes p from its fresh quote with the
    # engine's blend (owner, Nov 20); the stored p_yes above never orders a leg.
    "p_books", "p_espn", "stale_outside",
    # The game's teams in words, for the leg reasons (owner, Nov 20).
    "game_title")


def parlay_candidates(*, tests: bool = False, games: Sequence[str] | None = None,
                      conn: psycopg.Connection | None = None) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """(the candidate markets as dicts keyed by PARLAY_CANDIDATE_COLUMNS, and
    {sport: binary markets of not-eligible, not-started events}). Read only.
    `games` narrows the read to those games (the live twin test)."""
    with _brief_conn(conn) as c, c.transaction():
        rows = c.execute(PARLAY_CANDIDATES_SQL,
                         {"tests": tests, "games": None if games is None else list(games)}).fetchall()
        cut = dict(c.execute(PARLAY_CUT_SQL, {"tests": tests}).fetchall())
    return [dict(zip(PARLAY_CANDIDATE_COLUMNS, r)) for r in rows], cut


# ---------------------------------------------------------------- payout requests
# "Bet $X to win $Y" (E1; db/094; consensus/payout.py, docs/payout_target.md).
# The web inserts a payout_requests row (its trigger queues one build_payout
# job); the worker reads the board's combo candidates with their consensus
# (PARLAY_CANDIDATES_SQL's read, plus each event's Kalshi read time), searches
# in Python, and writes the answer and the settle in one transaction.

BUILD_PAYOUT_KIND: Final = "build_payout"

PAYOUT_REQUEST_SQL: Final = "SELECT id, stake, payout, status, is_test FROM payout_requests WHERE id = %(id)s"
#: The generator's candidate read (PARLAY_CANDIDATES_SQL) with the Kalshi read
#: time per market (leg_consensus_for's kalshi_at), so the search keeps fresh
#: legs only. The generator's own SQL is untouched.
PAYOUT_CANDIDATES_SQL: Final = PARLAY_CANDIDATES_SQL.replace(
    "f.p_books, f.p_espn, f.stale_outside, e.game_title",
    "f.p_books, f.p_espn, f.stale_outside, e.game_title, f.kalshi_at")
BOARD_PERIODS_SQL: Final = """
    SELECT s, public.kalshi_board_period(s) FROM unnest(%(series)s::text[]) AS s
"""
PAYOUT_ANSWER_INSERT_SQL: Final = """
    INSERT INTO payout_answers (request_id, tickets, nearest, target_price, candidates, rho_version, compute_ms)
    VALUES (%(request_id)s, %(tickets)s, %(nearest)s, %(target_price)s, %(candidates)s, %(rho_version)s,
            %(compute_ms)s)
"""
PAYOUT_ANSWER_SQL: Final = "UPDATE payout_requests SET status = 'answered' WHERE id = %(id)s AND status = 'queued'"
PAYOUT_SETTLE_SQL: Final = """
    UPDATE payout_requests SET status = 'failed', reason = %(reason)s WHERE id = %(id)s AND status = 'queued'
"""
PAYOUT_PRUNE_SQL: Final = "SELECT payout_prune()"


@dataclass(frozen=True)
class PayoutRequest:
    id: int
    stake: Decimal
    payout: Decimal
    status: str
    is_test: bool


def payout_request(request_id: int, *, conn: psycopg.Connection | None = None) -> PayoutRequest | None:
    with _brief_conn(conn) as c:
        row = c.execute(PAYOUT_REQUEST_SQL, {"id": request_id}).fetchone()
    return None if row is None else PayoutRequest(int(row[0]), Decimal(row[1]), Decimal(row[2]), row[3], bool(row[4]))


def payout_candidates(*, tests: bool = False, conn: psycopg.Connection | None = None
                      ) -> tuple[list[dict[str, Any]], dict[str, datetime]]:
    """(the candidate markets keyed by PARLAY_CANDIDATE_COLUMNS, {market: Kalshi read time}). Read only."""
    with _brief_conn(conn) as c, c.transaction():
        rows = c.execute(PAYOUT_CANDIDATES_SQL, {"tests": tests, "games": None}).fetchall()
    n = len(PARLAY_CANDIDATE_COLUMNS)
    return ([dict(zip(PARLAY_CANDIDATE_COLUMNS, r[:n])) for r in rows],
            {r[0]: r[n] for r in rows if r[n] is not None})


def board_periods(series: Sequence[str], *, conn: psycopg.Connection | None = None) -> dict[str, str | None]:
    """{series: its period (1H, 2Q, ...) or None}, by db/079's kalshi_board_period."""
    if not series:
        return {}
    with _brief_conn(conn) as c:
        return dict(c.execute(BOARD_PERIODS_SQL, {"series": sorted(set(series))}).fetchall())


def payout_answer(request_id: int, answer: Mapping[str, Any], *, conn: psycopg.Connection | None = None) -> None:
    """The answer, then the request answered: one transaction (db/094's guard
    refuses an answer to a request that is not queued, and answered without it)."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(PAYOUT_ANSWER_INSERT_SQL, dict(answer) | {"request_id": request_id, "tickets": Jsonb(answer["tickets"])})
        if c.execute(PAYOUT_ANSWER_SQL, {"id": request_id}).rowcount != 1:
            raise RuntimeError(f"payout_requests {request_id}: not queued at answer")


def payout_fail(request_id: int, reason: str, *, conn: psycopg.Connection | None = None) -> bool:
    with _brief_conn(conn) as c, c.transaction():
        return c.execute(PAYOUT_SETTLE_SQL, {"id": request_id, "reason": reason[:500]}).rowcount == 1


def payout_prune(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c, c.transaction():
        return int(c.execute(PAYOUT_PRUNE_SQL).fetchone()[0])


# ---------------------------------------------------------------- Kalshi combo links
# "Get Kalshi link" on a parlay ticket (db/104) or a Bet $X to win $Y ticket
# (db/106; consensus/combo_link_job.py;
# docs/superpowers/specs/2026-12-03-kalshi-combo-link-design.md). The web
# inserts a kalshi_combo_links row (its trigger queues one kalshi_combo_link
# job); the worker reads the ticket's legs (a parlay's from its commitment, a
# payout ticket's from the copy db/106's guard made from the answer), records
# the one signed call it is about to make (committed first: no record, no
# call), and settles the row once. Nothing here bets.

KALSHI_COMBO_LINK_KIND: Final = "kalshi_combo_link"

COMBO_LINK_REQUEST_SQL: Final = """
    SELECT l.id, l.status, l.is_test,
           coalesce(l.legs,
                    (SELECT jsonb_agg(jsonb_build_object('market_ticker', g ->> 'market_ticker',
                                                         'event_ticker', g ->> 'event_ticker',
                                                         'side', g ->> 'side') ORDER BY i)
                       FROM jsonb_array_elements(c.payload -> 'legs') WITH ORDINALITY AS t(g, i)), '[]'::jsonb)
      FROM kalshi_combo_links l LEFT JOIN commitments c ON c.id = l.commitment_id
     WHERE l.id = %(id)s
"""
COMBO_LINK_RECORD_CALL_SQL: Final = """
    INSERT INTO kalshi_signed_calls (link_id, method, path) VALUES (%(id)s, %(method)s, %(path)s)
"""
COMBO_LINK_CALLS_SQL: Final = "SELECT count(*) FROM kalshi_signed_calls WHERE link_id = %(id)s"
COMBO_LINK_ANSWER_SQL: Final = """
    UPDATE kalshi_combo_links
       SET status = 'answered', collection_ticker = %(collection)s, combo_event_ticker = %(event)s,
           combo_market_ticker = %(market)s, url = %(url)s, http_status = %(http_status)s
     WHERE id = %(id)s AND status = 'queued'
"""
COMBO_LINK_SETTLE_SQL: Final = """
    UPDATE kalshi_combo_links
       SET status = %(status)s, reason = %(reason)s, http_status = %(http_status)s, error_code = %(error_code)s
     WHERE id = %(id)s AND status = 'queued'
"""


@dataclass(frozen=True)
class ComboLinkRequest:
    id: int
    status: str
    is_test: bool
    #: Each leg as {market_ticker, event_ticker, side}: a parlay's from the commitment's payload, a
    #: payout ticket's from the link's own copy (db/106).
    legs: list[dict[str, str]]


def combo_link_request(link_id: int, *, conn: psycopg.Connection | None = None) -> ComboLinkRequest | None:
    with _brief_conn(conn) as c:
        row = c.execute(COMBO_LINK_REQUEST_SQL, {"id": link_id}).fetchone()
    return None if row is None else ComboLinkRequest(int(row[0]), row[1], bool(row[2]), list(row[3]))


def combo_link_record_call(link_id: int, method: str, path: str, is_test: bool, *,
                           conn: psycopg.Connection | None = None) -> None:
    """The signed call about to be made, committed before it is signed. db/104's
    stamp copies is_test from the link and refuses unless the link is still
    queued. A test link never reaches a signed call: refused here, before the
    record, so nothing is sent."""
    if is_test:
        raise RuntimeError(f"kalshi_combo_links {link_id}: a test link never reaches a signed call")
    with _brief_conn(conn) as c, c.transaction():
        c.execute(COMBO_LINK_RECORD_CALL_SQL, {"id": link_id, "method": method, "path": path})


def combo_link_calls(link_id: int, *, conn: psycopg.Connection | None = None) -> int:
    """How many signed calls were recorded for this link (one per link, ever: a retry checks first)."""
    with _brief_conn(conn) as c:
        return int(c.execute(COMBO_LINK_CALLS_SQL, {"id": link_id}).fetchone()[0])


#: A queued link whose job ended without settling it (Dec 3: the old worker had no
#: handler) gets ONE new job; a settled link, or one with a job still pending, none.
COMBO_LINK_REQUEUE_SQL: Final = """
    INSERT INTO job_queue (kind, payload)
    SELECT 'kalshi_combo_link', jsonb_build_object('link_id', l.id)
      FROM kalshi_combo_links l
     WHERE l.id = %(id)s AND l.status = 'queued'
       AND NOT EXISTS (SELECT 1 FROM job_queue q
                        WHERE q.kind = 'kalshi_combo_link' AND (q.payload ->> 'link_id')::bigint = l.id
                          AND q.status IN ('queued', 'running'))
    RETURNING id
"""


def combo_link_requeue(link_id: int, *, conn: psycopg.Connection | None = None) -> int | None:
    """The new job's id, or None when the link is settled or already has a pending job (scripts.kalshi_link_requeue)."""
    with _brief_conn(conn) as c, c.transaction():
        row = c.execute(COMBO_LINK_REQUEUE_SQL, {"id": link_id}).fetchone()
    return None if row is None else int(row[0])


def combo_link_answer(link_id: int, *, collection: str, event: str, market: str, url: str,
                      http_status: int | None, conn: psycopg.Connection | None = None) -> None:
    with _brief_conn(conn) as c, c.transaction():
        n = c.execute(COMBO_LINK_ANSWER_SQL, {"id": link_id, "collection": collection, "event": event,
                                              "market": market, "url": url, "http_status": http_status}).rowcount
    if n != 1:
        raise RuntimeError(f"kalshi_combo_links {link_id}: not queued at answer")


def combo_link_settle(link_id: int, status: str, reason: str, *, http_status: int | None = None,
                      error_code: str | None = None, conn: psycopg.Connection | None = None) -> bool:
    """refused or failed, with a reason: once (False if it was already settled)."""
    if status not in ("refused", "failed"):
        raise ValueError(f"combo_link_settle: {status!r} is not refused or failed")
    with _brief_conn(conn) as c, c.transaction():
        return c.execute(COMBO_LINK_SETTLE_SQL, {
            "id": link_id, "status": status, "reason": reason[:500], "http_status": http_status,
            "error_code": error_code[:100] if error_code else None}).rowcount == 1


#: P2.1 §6 (owner, 2026-11-24): a parlay leg's start as the board knows it now
#: (kalshi_board_events.starts_at: the linked schedule game, else Kalshi's
#: milestone). The close re-reads it to follow a postponed leg. Read only; an
#: event the board has pruned is simply absent.
BOARD_EVENT_STARTS_SQL: Final = """
    SELECT event_ticker, starts_at FROM kalshi_board_events
     WHERE event_ticker = ANY(%(events)s::text[]) AND starts_at IS NOT NULL
"""


def board_event_starts(event_tickers: Sequence[str], *, conn: psycopg.Connection | None = None) -> dict[str, datetime]:
    """{event ticker: its start on the board now} for the events still listed."""
    events = sorted(set(event_tickers))
    if not events:
        return {}
    with _brief_conn(conn) as c, c.transaction():
        return dict(c.execute(BOARD_EVENT_STARTS_SQL, {"events": events}).fetchall())


# --------------------------------------------------------------------------- the Parlays page (db/091)
#: Each recent parlay leg's display fields, copied from the board while the
#: board still holds them (it prunes 6 h after a game starts). Write-once.
PARLAY_LEGS_CAPTURE_SQL: Final = "SELECT parlay_leg_display_capture()"


def parlay_legs_capture(*, conn: psycopg.Connection | None = None) -> int:
    """Rows written (0 when every recent leg is already captured)."""
    with _brief_conn(conn) as c, c.transaction():
        return int(c.execute(PARLAY_LEGS_CAPTURE_SQL).fetchone()[0])


@dataclass(frozen=True)
class ParlayHit:
    commitment_id: int
    tier: str
    scope: str
    sport: str | None
    legs: int
    stake: Decimal
    paid: Decimal
    day: date


#: Real parlay tickets settled as a hit in the last `window`, not yet pushed.
#: The window keeps a deploy from pushing old hits (docs/parlays_page.md §1).
PARLAY_HITS_DUE_SQL: Final = """
    SELECT c.id, c.payload->>'tier', coalesce(c.payload->>'scope', 'sport'), c.payload->>'sport',
           jsonb_array_length(c.payload->'legs'), (c.payload->>'capital_at_risk')::numeric,
           (r.detail->>'proceeds')::numeric, (c.committed_at AT TIME ZONE 'America/Chicago')::date
      FROM resolutions r
      JOIN commitments c ON c.id = r.commitment_id
      JOIN agents a ON a.id = c.agent_id
     WHERE r.outcome = 'hit' AND r.resolved_at > now() - %(window)s
       AND a.slug IN ('parlay_safer', 'parlay_mid', 'parlay_lotto') AND NOT a.is_test AND c.mode = 'paper'
       AND NOT EXISTS (SELECT 1 FROM parlay_hit_pushes p WHERE p.commitment_id = c.id)
     ORDER BY r.resolved_at, c.id
"""


def parlay_hits_due(window: timedelta, *, conn: psycopg.Connection | None = None) -> list[ParlayHit]:
    with _brief_conn(conn) as c, c.transaction():
        return [ParlayHit(*row) for row in c.execute(PARLAY_HITS_DUE_SQL, {"window": window}).fetchall()]


PARLAY_HIT_PUSHED_SQL: Final = """
    INSERT INTO parlay_hit_pushes (commitment_id, notification_id) VALUES (%s, %s)
    ON CONFLICT (commitment_id) DO NOTHING
"""


def parlay_hit_pushed(commitment_id: int, notification_id: int | None, *,
                      conn: psycopg.Connection | None = None) -> None:
    """Records that a ticket's hit was pushed (append-only; once per ticket)."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(PARLAY_HIT_PUSHED_SQL, (commitment_id, notification_id))


@dataclass(frozen=True)
class SlotCount:
    tier: str
    scope: str
    n: int


#: Real paper parlay tickets committed in [start, end), by tier and scope (the ready push).
PARLAY_SLOT_COUNTS_SQL: Final = """
    SELECT c.payload->>'tier', coalesce(c.payload->>'scope', 'sport'), count(*)
      FROM commitments c
      JOIN agents a ON a.id = c.agent_id
     WHERE a.slug IN ('parlay_safer', 'parlay_mid', 'parlay_lotto') AND NOT a.is_test AND c.mode = 'paper'
       AND c.committed_at >= %(start)s AND c.committed_at < %(end)s
     GROUP BY 1, 2
"""


def parlay_slot_counts(start: datetime, end: datetime, *, conn: psycopg.Connection | None = None) -> list[SlotCount]:
    with _brief_conn(conn) as c, c.transaction():
        rows = c.execute(PARLAY_SLOT_COUNTS_SQL, {"start": start, "end": end}).fetchall()
        return [SlotCount(str(t), str(s), int(n)) for t, s, n in rows]


#: A push of this kind and deep link that went out (a failed send may be retried).
NOTIFICATION_SENT_SQL: Final = """
    SELECT EXISTS (SELECT 1 FROM notifications
                    WHERE kind = %(kind)s AND deep_link = %(link)s AND status <> 'failed')
"""


def notification_sent(kind: str, deep_link: str, *, conn: psycopg.Connection | None = None) -> bool:
    with _brief_conn(conn) as c, c.transaction():
        return bool(c.execute(NOTIFICATION_SENT_SQL, {"kind": kind, "link": deep_link}).fetchone()[0])

# ----------------------------------------------------------------- fit lab
# Fit Lab Phase 6.1 (db/096; docs/fitlab_phase61.md). /api/inbox writes an
# inbox_items row through inbox_receive() and, for an image, ONE job_queue row
# `vision_detect` {item_id, image_url (a 1-hour signed Storage URL)}. The
# worker reads the item, runs core/vision.py, and writes the extraction, its
# items and the 'detected' event in ONE transaction. A failure writes a
# 'failed' event with its reason and raises (the queue retries).

VISION_DETECT_KIND: Final = "vision_detect"

INBOX_ITEM_SQL: Final = """
    SELECT id, kind, width, height, storage_path, is_test FROM inbox_items WHERE id = %(id)s
"""
EXTRACTION_FOR_ITEM_SQL: Final = "SELECT id FROM extractions WHERE inbox_item_id = %(id)s"
EXTRACTION_INSERT_SQL: Final = """
    INSERT INTO extractions (source, inbox_item_id, storage_path, label, width, height, schema, model,
                             ai_usage_id, result, item_count)
    VALUES (%(source)s, %(inbox_item_id)s, %(storage_path)s, %(label)s, %(width)s, %(height)s, %(schema)s,
            %(model)s, %(ai_usage_id)s, %(result)s, %(item_count)s)
    RETURNING id
"""
EXTRACTION_ITEM_INSERT_SQL: Final = """
    INSERT INTO extraction_items (extraction_id, idx, kind, category, slot, slot_flagged, attributes,
                                  brand_guess, confidence, x0, y0, x1, y1)
    VALUES (%(extraction_id)s, %(idx)s, %(kind)s, %(category)s, %(slot)s, %(slot_flagged)s, %(attributes)s,
            %(brand_guess)s, %(confidence)s, %(x0)s, %(y0)s, %(x1)s, %(y1)s)
"""
INBOX_EVENT_INSERT_SQL: Final = """
    INSERT INTO inbox_item_events (item_id, status, reason, extraction_id)
    VALUES (%(item_id)s, %(status)s, %(reason)s, %(extraction_id)s)
"""


@dataclass(frozen=True)
class InboxItem:
    id: int
    kind: str
    width: int | None
    height: int | None
    storage_path: str | None
    is_test: bool


def inbox_item(item_id: int, *, conn: psycopg.Connection | None = None) -> InboxItem | None:
    with _brief_conn(conn) as c:
        row = c.execute(INBOX_ITEM_SQL, {"id": item_id}).fetchone()
    return None if row is None else InboxItem(int(row[0]), row[1], row[2], row[3], row[4], bool(row[5]))


def extraction_for_item(item_id: int, *, conn: psycopg.Connection | None = None) -> int | None:
    """The extraction already written for an inbox item (a retry after the write), else None."""
    with _brief_conn(conn) as c:
        row = c.execute(EXTRACTION_FOR_ITEM_SQL, {"id": item_id}).fetchone()
    return None if row is None else int(row[0])


def _item_row(extraction_id: int, item: Any) -> dict[str, Any]:
    x0, y0, x1, y1 = item.box
    return {"extraction_id": extraction_id, "idx": item.idx, "kind": item.kind, "category": item.category,
            "slot": item.slot, "slot_flagged": item.slot_flagged, "attributes": Jsonb(item.attributes),
            "brand_guess": item.brand_guess, "confidence": Jsonb(item.confidence),
            "x0": x0, "y0": y0, "x1": x1, "y1": y1}


def extraction_write(*, source: str, schema: str, model: str, result: Mapping[str, Any], items: Sequence[Any],
                     width: int, height: int, ai_usage_id: int | None, inbox_item_id: int | None = None,
                     storage_path: str | None = None, label: str | None = None,
                     conn: psycopg.Connection | None = None) -> int:
    """One vision result: the extraction, its items and, for an inbox item, the
    'detected' event. One transaction; db/096 refuses a second extraction for an
    item (UNIQUE) and forces path, size and is_test from it."""
    with _brief_conn(conn) as c, c.transaction():
        ext_id = int(c.execute(EXTRACTION_INSERT_SQL, {
            "source": source, "inbox_item_id": inbox_item_id, "storage_path": storage_path, "label": label,
            "width": width, "height": height, "schema": schema, "model": model, "ai_usage_id": ai_usage_id,
            "result": Jsonb(dict(result)), "item_count": len(items)}).fetchone()[0])
        if items:
            with c.cursor() as cur:
                cur.executemany(EXTRACTION_ITEM_INSERT_SQL, [_item_row(ext_id, i) for i in items])
        if inbox_item_id is not None:
            c.execute(INBOX_EVENT_INSERT_SQL, {"item_id": inbox_item_id, "status": "detected",
                                               "reason": None, "extraction_id": ext_id})
    return ext_id


def inbox_item_failed(item_id: int, reason: str, *, conn: psycopg.Connection | None = None) -> None:
    """A 'failed' event with its reason (append-only; a later success adds 'detected')."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(INBOX_EVENT_INSERT_SQL, {"item_id": item_id, "status": "failed",
                                           "reason": (" ".join(reason.split()) or "unknown")[:500],
                                           "extraction_id": None})


# Fit Lab 6.5 (db/100; docs/fitlab_phase65.md §6). The database queues ONE
# `style_dna` job 20 minutes after the last real change (a reference marked,
# a piece saved or moved, a fit saved); past the day's 4th rebuild it waits
# for 00:20 Chicago. The worker reads what Style DNA is built from (text
# only, real rows only) and writes a new version; the table refuses a 5th
# real rebuild in one Chicago day.

STYLE_DNA_KIND: Final = "style_dna"

STYLE_DNA_TODAY_SQL: Final = "SELECT style_dna_today()"
STYLE_DNA_REQUEUE_SQL: Final = """
    INSERT INTO job_queue (kind, payload, run_after)
    SELECT 'style_dna', '{}'::jsonb, style_dna_next_run()
     WHERE NOT EXISTS (SELECT 1 FROM job_queue WHERE kind = 'style_dna' AND status = 'queued')
"""
STYLE_REFS_SQL: Final = """
    SELECT jsonb_agg(jsonb_build_object('category', i.category, 'slot', i.slot, 'attributes', i.attributes)
                     ORDER BY i.idx)
      FROM v_style_refs r JOIN extraction_items i ON i.extraction_id = r.extraction_id
     WHERE NOT r.is_test AND i.kind IN ('clothing', 'footwear', 'accessory')
     GROUP BY r.extraction_id
     ORDER BY max(r.marked_at) DESC
     LIMIT 20
"""
STYLE_PIECES_SQL: Final = """
    SELECT slot, category, title, brand, color, status FROM pieces
     WHERE NOT is_test AND status IN ('owned', 'want')
     ORDER BY created_at DESC LIMIT 150
"""
STYLE_FITS_SQL: Final = """
    SELECT (SELECT jsonb_agg(jsonb_build_object('slot', el ->> 'slot', 'color', p.color))
              FROM jsonb_array_elements(v.layout) el LEFT JOIN pieces p ON p.id = (el ->> 'piece_id')::bigint)
      FROM fits f
      JOIN LATERAL (SELECT fv.layout FROM fit_versions fv WHERE fv.fit_id = f.id ORDER BY fv.version DESC LIMIT 1) v ON true
     WHERE NOT f.is_test AND NOT f.archived
     ORDER BY f.updated_at DESC LIMIT 30
"""
STYLE_INSPO_SQL: Final = """
    SELECT i.category, i.slot, i.attributes
      FROM extraction_items i JOIN extractions e ON e.id = i.extraction_id
     WHERE NOT e.is_test AND e.schema = 'scene_items' AND e.created_at > now() - interval '30 days'
       AND i.kind IN ('clothing', 'footwear', 'accessory')
       AND NOT EXISTS (SELECT 1 FROM v_style_refs r WHERE r.extraction_id = e.id)
     ORDER BY e.created_at DESC, i.idx LIMIT 120
"""
STYLE_DNA_INSERT_SQL: Final = """
    INSERT INTO style_dna (summary, palette, silhouettes, staples, sources, model, ai_usage_id)
    VALUES (%(summary)s, %(palette)s, %(silhouettes)s, %(staples)s, %(sources)s, %(model)s, %(ai_usage_id)s)
    RETURNING version
"""


@dataclass(frozen=True)
class StyleInputs:
    """What Style DNA reads: each reference image's worn items, the Rack (owned and
    want), saved fits (their pieces' slots and colours) and the last 30 days' Inspo."""
    refs: list[list[dict[str, Any]]]
    pieces: list[dict[str, Any]]
    fits: list[list[dict[str, Any]]]
    inspo: list[dict[str, Any]]


def style_dna_today(*, conn: psycopg.Connection | None = None) -> int:
    with _brief_conn(conn) as c:
        return int(c.execute(STYLE_DNA_TODAY_SQL).fetchone()[0])


def style_dna_requeue_tomorrow(*, conn: psycopg.Connection | None = None) -> None:
    """Past the day's cap: one queued job at the next allowed time (00:20 Chicago tomorrow)."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(STYLE_DNA_REQUEUE_SQL)


def style_dna_inputs(*, conn: psycopg.Connection | None = None) -> StyleInputs:
    with _brief_conn(conn) as c:
        refs = [r[0] for r in c.execute(STYLE_REFS_SQL).fetchall()]
        cols = ("slot", "category", "title", "brand", "color", "status")
        pieces = [dict(zip(cols, r)) for r in c.execute(STYLE_PIECES_SQL).fetchall()]
        fits = [r[0] or [] for r in c.execute(STYLE_FITS_SQL).fetchall()]
        inspo = [{"category": r[0], "slot": r[1], "attributes": r[2] or {}}
                 for r in c.execute(STYLE_INSPO_SQL).fetchall()]
    return StyleInputs(refs, pieces, fits, inspo)


def style_dna_write(*, summary: str, palette: Sequence[Mapping[str, str]], silhouettes: Sequence[str],
                    staples: Sequence[str], sources: Mapping[str, int], model: str, ai_usage_id: int | None,
                    conn: psycopg.Connection | None = None) -> int:
    """A new Style DNA version (append-only); returns its version number."""
    with _brief_conn(conn) as c, c.transaction():
        row = c.execute(STYLE_DNA_INSERT_SQL, {
            "summary": summary, "palette": Jsonb(list(palette)), "silhouettes": list(silhouettes),
            "staples": list(staples), "sources": Jsonb(dict(sources)), "model": model,
            "ai_usage_id": ai_usage_id}).fetchone()
    return int(row[0])


# --------------------------------------------------------------------- My Bets
# The owner's REAL Kalshi bets (db/110; venues/kalshi/account_job.py). Fills and
# settlements are stored as Kalshi gave them; my_bets is worked out from them and
# replaced in place. Never a commitment, never blended with paper.

MY_BETS_STATE_SQL: Final = """
    SELECT status, fills_from, settlements_from, backfilled_at FROM kalshi_account_state
"""
MY_BETS_STATUS_SQL: Final = """
    UPDATE kalshi_account_state SET status = %(status)s, detail = %(detail)s, updated_at = now()
     WHERE (status, detail) IS DISTINCT FROM (%(status)s::text, %(detail)s::text)
"""
MY_BETS_READ_SQL: Final = """
    UPDATE kalshi_account_state
       SET status = 'connected', detail = NULL, read_at = now(), updated_at = now(),
           fills_from = greatest(fills_from, %(at)s), settlements_from = greatest(settlements_from, %(at)s),
           backfilled_at = coalesce(backfilled_at, now())
"""
MY_BETS_FILL_SQL: Final = """
    INSERT INTO my_bet_fills (fill_id, ticker, side, count, yes_price, no_price, fee, filled_at)
    VALUES (%(id)s, %(ticker)s, %(side)s, %(count)s, %(yes_price)s, %(no_price)s, %(fee)s, %(at)s)
    ON CONFLICT (fill_id) DO NOTHING
"""
MY_BETS_SETTLEMENT_SQL: Final = """
    INSERT INTO my_bet_settlements (ticker, result, yes_count, no_count, revenue, fee_cost, settled_at)
    VALUES (%(ticker)s, %(result)s, %(yes_count)s, %(no_count)s, %(revenue)s, %(fee_cost)s, %(at)s)
    ON CONFLICT (ticker) DO NOTHING
"""
MY_BETS_FILLS_SQL: Final = """
    SELECT fill_id, ticker, side, count, yes_price, no_price, fee, filled_at
      FROM my_bet_fills WHERE ticker = ANY (%(tickers)s::text[])
"""
MY_BETS_SETTLEMENTS_SQL: Final = """
    SELECT ticker, result, yes_count, no_count, revenue, settled_at
      FROM my_bet_settlements WHERE ticker = ANY (%(tickers)s::text[])
"""
#: Still moving: open, or not yet explained by its trades.
MY_BETS_UNSETTLED_SQL: Final = """
    SELECT ticker FROM my_bets WHERE NOT is_test AND (status = 'open' OR check_note IS NOT NULL)
"""
MY_BETS_WRITE_SQL: Final = """
    INSERT INTO my_bets AS b (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, profit,
                              at_risk, to_win, opened_at, closed_at, check_note)
    VALUES (%(ticker)s, %(side)s, %(status)s, %(contracts)s, %(avg_price)s, %(staked)s, %(fees)s, %(got_back)s,
            %(realised)s, %(profit)s, %(at_risk)s, %(to_win)s, %(opened_at)s, %(closed_at)s, %(check)s)
    ON CONFLICT (ticker) DO UPDATE
       SET side = EXCLUDED.side, status = EXCLUDED.status, contracts = EXCLUDED.contracts,
           avg_price = EXCLUDED.avg_price, staked = EXCLUDED.staked, fees = EXCLUDED.fees,
           got_back = EXCLUDED.got_back, realised = EXCLUDED.realised, profit = EXCLUDED.profit,
           at_risk = EXCLUDED.at_risk, to_win = EXCLUDED.to_win, opened_at = EXCLUDED.opened_at,
           closed_at = EXCLUDED.closed_at, check_note = EXCLUDED.check_note, updated_at = now()
     WHERE (b.side, b.status, b.contracts, b.avg_price, b.staked, b.fees, b.got_back, b.realised, b.profit,
            b.at_risk, b.to_win, b.opened_at, b.closed_at, b.check_note)
           IS DISTINCT FROM
           (EXCLUDED.side, EXCLUDED.status, EXCLUDED.contracts, EXCLUDED.avg_price, EXCLUDED.staked, EXCLUDED.fees,
            EXCLUDED.got_back, EXCLUDED.realised, EXCLUDED.profit, EXCLUDED.at_risk, EXCLUDED.to_win,
            EXCLUDED.opened_at, EXCLUDED.closed_at, EXCLUDED.check_note)
"""
MY_BETS_UNDESCRIBED_SQL: Final = """
    SELECT b.ticker FROM my_bets b
     WHERE NOT b.is_test AND NOT EXISTS (SELECT 1 FROM my_bet_markets m WHERE m.ticker = b.ticker)
     ORDER BY (b.status = 'open') DESC, b.closed_at DESC NULLS FIRST, b.ticker LIMIT %(limit)s
"""
MY_BETS_MARKET_SQL: Final = """
    INSERT INTO my_bet_markets (ticker, event_ticker, title, yes_label, no_label, combo, legs, misses_allowed)
    VALUES (%(ticker)s, %(event)s, %(title)s, %(yes_label)s, %(no_label)s, %(combo)s, %(legs)s, %(misses)s)
    ON CONFLICT (ticker) DO NOTHING
"""
#: Each market a bet stands on, once named (db/111).
MY_BET_LEGS_NEW_SQL: Final = """
    INSERT INTO my_bet_legs (ticker, event_ticker, is_test)
    SELECT DISTINCT ON (x.m) x.m, x.e, false FROM (
        SELECT l ->> 'm' AS m, l ->> 'e' AS e FROM my_bet_markets k, jsonb_array_elements(k.legs) l WHERE NOT k.is_test
        UNION ALL SELECT k.ticker, k.event_ticker FROM my_bet_markets k WHERE NOT k.combo AND NOT k.is_test) x
     WHERE x.m IS NOT NULL AND NOT EXISTS (SELECT 1 FROM my_bet_legs f WHERE f.ticker = x.m)
     ORDER BY x.m
    ON CONFLICT (ticker) DO NOTHING
"""
#: Never asked first, then the longest since. One Kalshi does not know is asked daily.
MY_BET_LEGS_DUE_SQL: Final = """
    SELECT ticker FROM my_bet_legs
     WHERE NOT is_test AND result IS NULL
       AND (asked_at IS NULL OR asked_at < now() - CASE WHEN title IS NULL THEN interval '1 day' ELSE interval '4 minutes' END)
     ORDER BY asked_at NULLS FIRST, id DESC LIMIT %(limit)s
"""
MY_BET_LEG_SAVE_SQL: Final = """
    UPDATE my_bet_legs SET title = coalesce(%(title)s, title), event_ticker = coalesce(event_ticker, %(event)s),
           result = %(result)s, final = %(final)s, settled_at = %(at)s, asked_at = now()
     WHERE ticker = %(ticker)s AND result IS NULL
"""
#: Events with no game of ours (sports_events) to name them.
MY_BET_GAMES_DUE_SQL: Final = """
    SELECT f.event_ticker FROM my_bet_legs f
     WHERE NOT f.is_test AND f.game IS NULL AND f.event_ticker IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM sports_events se WHERE se.kind = 'game'
                        AND split_part(se.kalshi_event_ticker, '-', 2) = split_part(f.event_ticker, '-', 2))
     GROUP BY f.event_ticker ORDER BY max(f.id) DESC LIMIT %(limit)s
"""
MY_BET_GAME_SAVE_SQL: Final = "UPDATE my_bet_legs SET game = %(game)s WHERE event_ticker = %(event)s AND NOT is_test"
#: Changes whenever an open bet does, or gets its legs (db/112). A few bytes, every minute.
MY_BETS_LIVE_VERSION_SQL: Final = """
    SELECT concat_ws(':', count(*), count(m.ticker), max(b.updated_at))
      FROM my_bets b LEFT JOIN my_bet_markets m ON m.ticker = b.ticker
     WHERE b.status = 'open' AND NOT b.is_test
"""
MY_BETS_LIVE_OPEN_SQL: Final = """
    SELECT b.ticker, b.side, b.contracts,
           CASE WHEN m.combo THEN m.legs
                ELSE jsonb_build_array(jsonb_build_object('m', m.ticker, 'e', m.event_ticker, 's', b.side)) END,
           m.misses_allowed, b.at_risk, b.to_win
      FROM my_bets b JOIN my_bet_markets m ON m.ticker = b.ticker
     WHERE b.status = 'open' AND NOT b.is_test ORDER BY b.ticker
"""
MY_BETS_LIVE_LAST_SQL: Final = """
    SELECT n.ticker, n.worth, n.pays, n.legs FROM my_bet_now n JOIN my_bets b ON b.ticker = n.ticker
     WHERE b.status = 'open' AND NOT n.is_test
"""
MY_BET_NOW_SQL: Final = """
    INSERT INTO my_bet_now (ticker, chance, worth, pays, legs, priced_at)
    VALUES (%(ticker)s, %(chance)s, %(worth)s, %(pays)s, %(legs)s, now())
    ON CONFLICT (ticker) DO UPDATE SET chance = EXCLUDED.chance, worth = EXCLUDED.worth, pays = EXCLUDED.pays,
           legs = EXCLUDED.legs, priced_at = EXCLUDED.priced_at
"""
MY_BET_LINE_SQL: Final = """
    INSERT INTO my_bet_line (ticker, chance, worth, pays) VALUES (%(ticker)s, %(chance)s, %(worth)s, %(pays)s)
"""
MY_BET_LINE_PRUNE_SQL: Final = """
    DELETE FROM my_bet_line
     WHERE id IN (SELECT id FROM my_bet_line ORDER BY id LIMIT 200) AND at < now() - interval '90 days'
"""
#: A leg comes in or goes out once.
MY_BET_MOMENT_SQL: Final = """
    INSERT INTO my_bet_moments (leg, side, kind, was, chance, moved)
    VALUES (%(leg)s, %(side)s, %(kind)s, %(was)s, %(chance)s, %(moved)s)
    ON CONFLICT (leg, side) WHERE kind IN ('in', 'out') DO NOTHING
"""


@dataclass(frozen=True)
class MyBetsState:
    status: str
    fills_from: datetime | None
    settlements_from: datetime | None
    backfilled_at: datetime | None


def my_bets_state(*, conn: psycopg.Connection | None = None) -> MyBetsState:
    with _brief_conn(conn) as c:
        row = c.execute(MY_BETS_STATE_SQL).fetchone()
    if row is None:
        raise RuntimeError("kalshi_account_state has no row (db/110)")
    return MyBetsState(*row)


def my_bets_status(status: str, detail: str | None, *, conn: psycopg.Connection | None = None) -> None:
    """not_connected, refused or failed. 'connected' is written only by a complete read (my_bets_save)."""
    if status not in ("not_connected", "refused", "failed"):
        raise ValueError(f"my_bets_status: {status!r}")
    with _brief_conn(conn) as c, c.transaction():
        c.execute(MY_BETS_STATUS_SQL, {"status": status, "detail": detail[:300] if detail else None})


def my_bets_save(fills: Sequence[Mapping[str, Any]], settlements: Sequence[Mapping[str, Any]], read_at: datetime,
                 work: Callable[[set[str], Callable[[set[str]], tuple[dict[str, list[tuple[Any, ...]]],
                                                                      dict[str, tuple[Any, ...]]]]],
                                Sequence[Mapping[str, Any]]],
                 *, conn: psycopg.Connection | None = None) -> tuple[int, int, int]:
    """One complete read, all or nothing: the new trades and settlements, the bets
    worked out again from everything stored, and only then where the next read
    starts. work(touched tickers, load) gives my_bets rows; load(tickers) reads
    the stored trades and settlements of those it wants. Returns (new trades, new settlements, bets changed)."""
    with _brief_conn(conn) as c, c.transaction():
        touched: set[str] = set()
        new_fills = new_settlements = changed = 0
        for f in fills:
            if c.execute(MY_BETS_FILL_SQL, f).rowcount:
                new_fills += 1
                touched.add(f["ticker"])
        for s in settlements:
            if c.execute(MY_BETS_SETTLEMENT_SQL, s).rowcount:
                new_settlements += 1
                touched.add(s["ticker"])
        touched.update(r[0] for r in c.execute(MY_BETS_UNSETTLED_SQL).fetchall())

        def load(tickers: set[str]) -> tuple[dict[str, list[tuple[Any, ...]]], dict[str, tuple[Any, ...]]]:
            args = {"tickers": sorted(tickers)}
            by: dict[str, list[tuple[Any, ...]]] = {}
            for r in c.execute(MY_BETS_FILLS_SQL, args).fetchall():
                by.setdefault(r[1], []).append(r)
            return by, {r[0]: r for r in c.execute(MY_BETS_SETTLEMENTS_SQL, args).fetchall()}

        for row in work(touched, load):
            changed += c.execute(MY_BETS_WRITE_SQL, row).rowcount
        c.execute(MY_BETS_READ_SQL, {"at": read_at})
    return new_fills, new_settlements, changed


def my_bets_settled(*, conn: psycopg.Connection | None = None) -> set[str]:
    """Every market Kalshi has settled for the owner."""
    with _brief_conn(conn) as c:
        return {r[0] for r in c.execute("SELECT ticker FROM my_bet_settlements WHERE NOT is_test").fetchall()}


def my_bets_undescribed(limit: int, *, conn: psycopg.Connection | None = None) -> list[str]:
    """Bets whose market has no words yet, open ones first."""
    with _brief_conn(conn) as c:
        return [r[0] for r in c.execute(MY_BETS_UNDESCRIBED_SQL, {"limit": limit}).fetchall()]


def my_bets_describe(row: Mapping[str, Any], *, conn: psycopg.Connection | None = None) -> None:
    with _brief_conn(conn) as c, c.transaction():
        c.execute(MY_BETS_MARKET_SQL, {**row, "legs": Jsonb(list(row["legs"]))})


def my_bet_legs_due(limit: int, *, conn: psycopg.Connection | None = None) -> list[str]:
    """Markets the owner's bets stand on that have no result yet; new ones are added first."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(MY_BET_LEGS_NEW_SQL)
        return [r[0] for r in c.execute(MY_BET_LEGS_DUE_SQL, {"limit": limit}).fetchall()]


def my_bet_legs_save(rows: Sequence[Mapping[str, Any]], *, conn: psycopg.Connection | None = None) -> None:
    """Each leg's words, and its result once Kalshi has paid on it (written once, db/111)."""
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany(MY_BET_LEG_SAVE_SQL, list(rows))


def my_bet_games_due(limit: int, *, conn: psycopg.Connection | None = None) -> list[str]:
    with _brief_conn(conn) as c:
        return [r[0] for r in c.execute(MY_BET_GAMES_DUE_SQL, {"limit": limit}).fetchall()]


def my_bet_game_save(event: str, game: str, *, conn: psycopg.Connection | None = None) -> None:
    """'' when Kalshi names none, so it is not asked again."""
    with _brief_conn(conn) as c, c.transaction():
        c.execute(MY_BET_GAME_SAVE_SQL, {"event": event, "game": game})


def my_bets_live_version(*, conn: psycopg.Connection | None = None) -> str:
    with _brief_conn(conn) as c:
        return str(c.execute(MY_BETS_LIVE_VERSION_SQL).fetchone()[0])


def my_bets_live_open(*, conn: psycopg.Connection | None = None) -> list[tuple[Any, ...]]:
    """(ticker, side, contracts, legs, misses allowed, put in, wins) of each open bet whose legs are known."""
    with _brief_conn(conn) as c:
        return list(c.execute(MY_BETS_LIVE_OPEN_SQL).fetchall())


def my_bets_live_last(*, conn: psycopg.Connection | None = None) -> list[tuple[Any, ...]]:
    """(ticker, worth, pays, legs) as last priced: what a restarted worker compares against."""
    with _brief_conn(conn) as c:
        return list(c.execute(MY_BETS_LIVE_LAST_SQL).fetchall())


def my_bets_live_save(now: Sequence[Mapping[str, Any]], points: Sequence[Mapping[str, Any]],
                      moments: Sequence[Mapping[str, Any]], *, conn: psycopg.Connection | None = None) -> None:
    """One pricing of the open bets, all or nothing (db/112)."""
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany(MY_BET_NOW_SQL, [{**r, "legs": Jsonb(r["legs"])} for r in now])
        if points:
            cur.execute(MY_BET_LINE_PRUNE_SQL)
            cur.executemany(MY_BET_LINE_SQL, [{k: r[k] for k in ("ticker", "chance", "worth", "pays")} for r in points])
        if moments:
            cur.executemany(MY_BET_MOMENT_SQL, list(moments))


#: The night runs from 6 AM Chicago, as my_bets_live's does (db/112).
BET_ALERT_STATE_SQL: Final = """
    SELECT (SELECT first_step FROM my_bet_alert_settings WHERE NOT is_test),
           (SELECT count(DISTINCT notification_id) FROM my_bet_alerts
             WHERE NOT is_test AND at >= (((now() AT TIME ZONE 'America/Chicago') - interval '6 hours')::date + time '06:00')
                                         AT TIME ZONE 'America/Chicago'),
           (SELECT coalesce(jsonb_object_agg(x.ticker, jsonb_build_array(x.step, x.offer)), '{}')
              FROM (SELECT ticker, coalesce(max(step), 0) AS step, coalesce(max(offer) FILTER (WHERE kind = 'offer'), 0) AS offer
                      FROM my_bet_alerts WHERE ticker = ANY (%(tickers)s) GROUP BY ticker) x)
"""
#: A leg's words, and its ESPN game when there is one (matched as my_bet_detail does, db/111).
BET_ALERT_LEGS_SQL: Final = """
    SELECT l.ticker, l.title, g.espn_id, g.espn_path, coalesce(g.status IN ('live', 'delayed'), false)
      FROM my_bet_legs l LEFT JOIN LATERAL (
           SELECT se.espn_id, lg.espn_path, se.status FROM sports_events se JOIN sports_leagues lg ON lg.code = se.league
            WHERE se.kind = 'game' AND NOT se.is_test
              AND split_part(se.kalshi_event_ticker, '-', 2) = split_part(l.event_ticker, '-', 2)
              AND starts_with(split_part(l.event_ticker, '-', 1), regexp_replace(split_part(se.kalshi_event_ticker, '-', 1), 'GAME$', ''))
            ORDER BY se.id LIMIT 1) g ON true
     WHERE l.ticker = ANY (%(tickers)s)
"""
BET_ALERT_SAVE_SQL: Final = """
    INSERT INTO my_bet_alerts (ticker, kind, step, chance, worth, offer, staked, notification_id)
    VALUES (%(ticker)s, %(kind)s, %(step)s, %(chance)s, %(worth)s, %(offer)s, %(staked)s, %(notification)s)
    ON CONFLICT (ticker, step) WHERE kind = 'worth' DO NOTHING
"""


@dataclass(frozen=True)
class BetAlertState:
    """first_step: 0 is off. tonight: alerts pushed. said: each bet's (highest multiple, best offer) alerted so far."""

    first_step: int
    tonight: int
    said: dict[str, tuple[float, float]]


@dataclass(frozen=True)
class AlertLeg:
    title: str | None
    espn_id: str | None
    path: str | None
    live: bool


def bet_alert_state(tickers: Sequence[str], *, conn: psycopg.Connection | None = None) -> BetAlertState:
    with _brief_conn(conn) as c:
        first, tonight, said = c.execute(BET_ALERT_STATE_SQL, {"tickers": list(tickers)}).fetchone()
    return BetAlertState(int(first), int(tonight), {k: (float(s), float(o)) for k, (s, o) in said.items()})


def bet_alert_legs(tickers: Sequence[str], *, conn: psycopg.Connection | None = None) -> dict[str, AlertLeg]:
    if not tickers:
        return {}
    with _brief_conn(conn) as c:
        return {t: AlertLeg(*rest) for t, *rest in c.execute(BET_ALERT_LEGS_SQL, {"tickers": list(tickers)}).fetchall()}


def bet_alert_save(rows: Sequence[Mapping[str, Any]], *, conn: psycopg.Connection | None = None) -> None:
    with _brief_conn(conn) as c, c.transaction(), c.cursor() as cur:
        cur.executemany(BET_ALERT_SAVE_SQL, list(rows))
