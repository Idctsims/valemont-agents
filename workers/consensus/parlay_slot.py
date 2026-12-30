"""The parlay slot's re-quote (Chat 8 Phase 4.4; docs/parlay_generator_plan.md §4.4).

One re-quote per slot, shared by the three tiers (owner, Nov 20):

    10:33 / 16:33 Chicago   parlay_requote (this module, a system job):
                            the candidate reader, then every candidate event
                            re-read from Kalshi (latest start first, the
                            re-quote's own 0.10 s pace floor), then consensus
                            p recomputed on the fresh mids; kept in worker
                            memory under the slot's key
    10:45 / 16:45 Chicago   parlay_safer, parlay_mid, parlay_lotto (adapters/
                            parlays.py) each take that slot's quotes; none of
                            them calls Kalshi

While the re-quote runs, `kb.SLOT_REQUOTE` is set and the board refresh
yields (JobSkipped: a success with a note, no alert). The job never runs at
boot; its misfire grace is 5 minutes, so a re-quote that cannot start by :38
does not run, and the slot is then empty with binding rule `fresh` (the tiers
find no quotes for it).

**Gated like the agents.** It does nothing (JobSkipped) unless the worker
runs ROSTER=production and at least one parlay agent is enabled: before the
owner switches the parlays on, it costs no Kalshi call and no refresh skip.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo

from consensus import parlay_legs as pl
from core import ledger, memory, push
from core.jobs import JobSkipped
from venues.kalshi import board as kb

log = logging.getLogger("valemont.parlay_slot")

JOB = "parlay_requote"
OWNER_TZ = ZoneInfo("America/Chicago")
#: The stamped commit times (pre-registration §2) and the re-quote's start (owner, Nov 20).
SLOT_HOURS = (10, 16)
REQUOTE_MINUTE = 33
COMMIT_MINUTE = 45
#: A re-quote that cannot start within this of :33 does not run (owner, Nov 20).
MISFIRE_GRACE_S = 300
#: Twice a day; the longest gap is 16:33 -> 10:33 (18 h). The monitor calls it stale after 2x.
INTERVAL_S = 18 * 60 * 60
AGENTS = ("parlay_safer", "parlay_mid", "parlay_lotto")
#: A re-quote still running at this minute logs at ERROR (owner, Nov 30).
LATE_WARN_MINUTE = 43
#: The lost-slot push (owner, Nov 30: never again a lost slot recorded as success).
LOST_KIND = "parlay_slot_lost"
HEALTH_PAGE = "/settings/health"


def slot_key(at: datetime) -> tuple[date, str]:
    """(the Chicago date, 'am' | 'pm') of the slot `at` belongs to."""
    local = at.astimezone(OWNER_TZ)
    return local.date(), ("am" if local.hour < 13 else "pm")


def slot_label(key: tuple[date, str]) -> str:
    return f"{key[0].isoformat()} {key[1]}"


def _at_minute(key: tuple[date, str], minute: int) -> datetime:
    hour = SLOT_HOURS[0] if key[1] == "am" else SLOT_HOURS[1]
    return datetime(key[0].year, key[0].month, key[0].day, hour, minute, tzinfo=OWNER_TZ).astimezone(timezone.utc)


def commit_at(key: tuple[date, str]) -> datetime:
    """The slot's stamped commit time (:45 Chicago), in UTC."""
    return _at_minute(key, COMMIT_MINUTE)


def warn_at(key: tuple[date, str]) -> datetime:
    return _at_minute(key, LATE_WARN_MINUTE)


class SlotLost(Exception):
    """The re-quote finished after its slot's commit: the tiers found no quotes
    and recorded the slot empty on `fresh`. Raised by the job after the push, so
    job_health records a failure, never a success (owner, Nov 30)."""


#: Re-quotes in progress (slot key -> start) and the slots already alerted, in worker memory.
_RUNNING: dict[tuple[date, str], datetime] = {}
_ALERTED: set[tuple[date, str]] = set()
_LOCK = threading.Lock()


def running_since(key: tuple[date, str]) -> datetime | None:
    with _LOCK:
        return _RUNNING.get(key)


def lost_message(key: tuple[date, str], why: str) -> push.Message:
    return push.Message(kind=LOST_KIND, title=f"Parlay slot lost: {slot_label(key)}", body=why,
                        deep_link=HEALTH_PAGE, tag=f"parlay-slot-lost-{key[0].isoformat()}-{key[1]}")


def alert_lost(key: tuple[date, str], why: str, *, send: Callable[[push.Message], Any] | None = None) -> bool:
    """One push per lost slot, whoever finds it first (the re-quote finishing late,
    or the first tier at :45 when no re-quote ran). Logged at ERROR either way.
    False when this slot was already alerted."""
    with _LOCK:
        if key in _ALERTED:
            return False
        _ALERTED.add(key)
        for k in sorted(_ALERTED)[:-4]:
            _ALERTED.discard(k)
    log.error("PARLAY SLOT LOST %s: %s", slot_label(key), why)
    (send or push.send)(lost_message(key, why))
    return True


def no_quotes_at_commit(key: tuple[date, str], at: datetime, *,
                        send: Callable[[push.Message], Any] | None = None) -> str:
    """What a tier records when it finds no quotes for its slot. Pushes only when
    no re-quote is running: a running one pushes when it finishes, with its wall
    time (one push per slot)."""
    since = running_since(key)
    if since is not None:
        why = (f"re-quote still running at the commit ({(at - since).total_seconds():.0f} s since "
               f"{since.astimezone(OWNER_TZ):%H:%M:%S} Chicago)")
        log.error("PARLAY SLOT %s: %s; every tier is empty on `fresh`", slot_label(key), why)
        return why
    why = "no re-quote for this slot (it did not start, or it failed: see parlay_requote in job_health)"
    alert_lost(key, f"Every tier is empty on `fresh`: {why}.", send=send)
    return why


@dataclass
class SlotQuotes:
    """One slot's re-quote: the candidate markets (consensus p recomputed on the
    fresh mids), the fresh quotes, and the run's figures."""

    key: tuple[date, str]
    markets: list[pl.Market]
    quotes: dict[str, pl.Quote]
    cut: dict[str, int]
    requote: pl.Requote
    started_at: datetime
    finished_at: datetime
    read_seconds: float
    normalized: set[str] = field(default_factory=set)

    def summary(self) -> dict[str, Any]:
        rq = self.requote
        return {"slot": f"{self.key[0].isoformat()} {self.key[1]}", "candidate_markets": len(self.markets),
                "events_asked": rq.events_asked, "events_skipped": rq.events_skipped, "cap": rq.cap,
                "calls": rq.calls, "limited_429": rq.limited, "share_429": round(rq.share_429, 4),
                "seconds": round(rq.seconds, 1), "bytes": rq.bytes, "pace_end": round(rq.pace, 2),
                "series_reads": rq.series_reads, "event_reads": rq.event_reads, "markets_read": rq.markets_read,
                "answer_ms": rq.answer_ms(),
                "read_seconds": round(self.read_seconds, 1), "started_at": self.started_at.isoformat(),
                "finished_at": self.finished_at.isoformat()}


#: The slot store, in worker memory: the latest re-quote only (owner, Nov 30:
#: two were kept, ~22 MB of objects each on an 11k-market board, held for 18 h;
#: the tiers read only their own slot). Dropped at :55 by `drop_job`.
_STORE: dict[tuple[date, str], SlotQuotes] = {}
_STORE_LOCK = threading.Lock()
#: The slot's quotes are dropped after the :45 commit (owner, Nov 30), then the
#: freed heap handed back (core/memory.release): the tiers finish within a minute.
DROP_JOB = "parlay_slot_drop"
DROP_MINUTE = 55


def put(data: SlotQuotes) -> None:
    with _STORE_LOCK:
        _STORE.clear()
        _STORE[data.key] = data


def drop_job(*, release: Callable[[], None] = memory.release) -> RequoteResult:
    """parlay_slot_drop (10:55 and 16:55 Chicago, never at boot): forget the
    slot's quotes once its tiers have committed, then release the heap."""
    with _STORE_LOCK:
        dropped = [slot_label(k) for k in sorted(_STORE)]
        _STORE.clear()
    release()
    return RequoteResult(f"dropped {', '.join(dropped) or 'nothing'}")


def get(key: tuple[date, str]) -> SlotQuotes | None:
    with _STORE_LOCK:
        return _STORE.get(key)


@dataclass(frozen=True)
class RequoteResult:
    job_note: str


def gate_open(environ: dict[str, str] | None = None,
              enabled: Callable[[str], bool] = ledger.agent_enabled) -> str | None:
    """None when the re-quote should run, else why not (the JobSkipped note)."""
    env = os.environ if environ is None else environ
    if env.get("ROSTER", "").strip().lower() != "production":
        return "ROSTER is not production: no parlay agent runs"
    if not any(enabled(slug) for slug in AGENTS):
        return "no parlay agent is enabled (agents.enabled)"
    return None


def requote_slot(*, now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
                 read: Callable[[], tuple[list[dict[str, Any]], dict[str, int]]] = ledger.parlay_candidates,
                 requote: Callable[..., pl.Requote] = pl.requote,
                 timer: Callable[[float, Callable[[], None]], Any] = threading.Timer) -> SlotQuotes:
    """The re-quote itself, with the refresh held off for its whole length. A
    timer logs at ERROR if it is still running at :43 (owner, Nov 30)."""
    started = now()
    key = slot_key(started)
    delay = (warn_at(key) - started).total_seconds()

    def still_running() -> None:
        log.error("PARLAY RE-QUOTE %s STILL RUNNING at :%02d, %.0f s in; the :%02d commit is at risk",
                  slot_label(key), LATE_WARN_MINUTE, (now() - started).total_seconds(), COMMIT_MINUTE)

    warn = timer(delay, still_running) if delay > 0 else None  # a run begun after :43 (by hand) has no warning
    if warn is not None:
        warn.daemon = True
        warn.start()
    with _LOCK:
        _RUNNING[key] = started
    kb.SLOT_REQUOTE.set()
    try:
        t0 = time.monotonic()
        rows, cut = read()
        read_s = time.monotonic() - t0
        markets = pl.markets_from_rows(rows)
        # The raw rows are most of the slot's memory; held through the ~80 s of
        # Kalshi calls, they left the worker ~20 MB heavier for good (Dec 29).
        del rows
        rq = requote(pl.requote_order(markets))
        fresh = pl.with_fresh_p(markets, rq.quotes)
        del markets
        data = SlotQuotes(key=slot_key(started), markets=fresh, quotes=dict(rq.quotes), cut=dict(cut), requote=rq,
                          started_at=started, finished_at=now(), read_seconds=read_s,
                          normalized=pl.normalized_events(fresh, rq.quotes))
    finally:
        kb.SLOT_REQUOTE.clear()
        if warn is not None:
            warn.cancel()
        with _LOCK:
            _RUNNING.pop(key, None)
    put(data)
    return data


def requote_job(*, release: Callable[[], None] = memory.release) -> RequoteResult:
    """The parlay_requote system job (10:33 and 16:33 Chicago, never at boot).
    Ends by releasing the heap, as every other big job does (core/memory.py;
    owner, Nov 30: the re-quote's freed JSON pages were never handed back, and
    each big board ratcheted the worker's RSS up)."""
    closed = gate_open()
    if closed is not None:
        raise JobSkipped(closed)
    try:
        return _requote_job()
    finally:
        release()


def _requote_job() -> RequoteResult:
    data = requote_slot()
    s = data.summary()
    log.info("parlay re-quote %s: %s", s["slot"], s)
    wall = (data.finished_at - data.started_at).total_seconds()
    if data.finished_at > commit_at(data.key):
        why = (f"The re-quote ran {wall:.0f} s ({s['calls']} calls, 429s {s['share_429']:.2%}, pace at the end "
               f"{s['pace_end']} s) and finished {data.finished_at.astimezone(OWNER_TZ):%H:%M:%S} Chicago, after "
               f"the :{COMMIT_MINUTE:02d} commit. Every tier is empty on `fresh`.")
        alert_lost(data.key, why)
        raise SlotLost(f"{s['slot']}: {why}")
    return RequoteResult(
        f"{s['slot']}: {s['candidate_markets']} markets, {s['events_asked']} events, {s['calls']} calls "
        f"({s['series_reads']} series, {s['event_reads']} event reads), "
        f"429s {s['limited_429']} ({s['share_429']:.2%}), {s['seconds']} s; answer p50 "
        f"{s['answer_ms'].get('p50')} p90 {s['answer_ms'].get('p90')} max {s['answer_ms'].get('max')} ms")
