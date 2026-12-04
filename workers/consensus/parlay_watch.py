"""The Parlays page's two worker jobs (Chat 8 Phase 4.5; docs/parlays_page.md).

    parlay_legs_capture  every 15 min: copies each recent parlay leg's display
                         fields (player, stat, line, team, period, game) from
                         the board into parlay_leg_display (db/091), before
                         the board prunes them 6 h after the game starts. A
                         leg is committed before its game starts, so a 15
                         minute cadence never misses one. Write-once.
    parlay_hit_push      every 5 min: one push per ticket that settled as a
                         hit (owner-delegated call, Nov 24: hits only; a bust
                         would be noise). Only hits settled in the last 12 h,
                         so a deploy never pushes old ones. Pushed, then
                         recorded in parlay_hit_pushes (append-only, once per
                         ticket): a failure between the two is a duplicate
                         push at worst, never a lost one.
    parlay_ready_push    every 5 min: one push per slot once its tickets are
                         made (owner, Dec 3), counted by tier, from 3 minutes
                         after the :45 commit (every tier is done within ~1)
                         to 3 h after it (a deploy never replays an old slot).
                         An empty slot pushes nothing: a lost one has its own
                         push (parlay_slot). Once per slot: the notification's
                         deep link names the slot, and a sent one is never
                         sent again.

Nothing here writes a ledger row, and nothing bets (CLAUDE.md §1). Paper.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Callable

from consensus import parlay_slot
from core import ledger, push

log = logging.getLogger("valemont.parlay_watch")

CAPTURE_JOB = "parlay_legs_capture"
CAPTURE_INTERVAL_S = 15 * 60
HIT_JOB = "parlay_hit_push"
HIT_INTERVAL_S = 5 * 60
#: A hit older than this is never pushed (a deploy or an outage does not replay history).
HIT_WINDOW = timedelta(hours=12)
PAGE = "/betting/parlays"

TIER_NAMES = {"safer": "Safer", "mid": "Mid", "lotto": "Lotto"}


def capture_job() -> int:
    n = ledger.parlay_legs_capture()
    log.info("parlay_legs_capture: %d legs captured", n)
    return n


def _usd(x: Decimal) -> str:
    return f"${x:,.2f}"


def hit_message(hit: ledger.ParlayHit) -> push.Message:
    """'Parlay hit: Mid ×6.32' / 'NHL · 9 legs · paid $100.00 on a $15.83 paper stake'."""
    tier = TIER_NAMES.get(hit.tier, hit.tier.title())
    if hit.scope == "cross_sport":
        tier += " cross-sport"
    mult = (hit.paid / hit.stake) if hit.stake else Decimal(0)
    where = "Cross-sport" if hit.scope == "cross_sport" else (hit.sport or "")
    return push.Message(
        kind="parlay_hit",
        title=f"Parlay hit: {tier} ×{mult:.2f}",
        body=f"{where} · {hit.legs} legs · paid {_usd(hit.paid)} on a {_usd(hit.stake)} paper stake",
        deep_link=f"{PAGE}?day={hit.day.isoformat()}",
        tag=f"parlay-hit-{hit.commitment_id}",
    )


@dataclass(frozen=True)
class HitRun:
    due: int
    pushed: int

    @property
    def job_note(self) -> str:
        return f"{self.pushed} of {self.due} hits pushed"

    def __str__(self) -> str:
        return self.job_note


def hit_push_job(*, send: Callable[[push.Message], Any] | None = None) -> HitRun:
    """Pushes each due hit once. A failed send raises (job_health records it;
    the next run retries, because nothing was recorded)."""
    send = send or push.send
    due = ledger.parlay_hits_due(HIT_WINDOW)
    pushed = 0
    for hit in due:
        results = send(hit_message(hit))
        nid = None
        for r in results or ():
            nid = getattr(r, "notification_id", None) or nid
        ledger.parlay_hit_pushed(hit.commitment_id, nid)
        pushed += 1
    run = HitRun(due=len(due), pushed=pushed)
    log.info("parlay_hit_push: %s", run)
    return run


READY_JOB = "parlay_ready_push"
READY_INTERVAL_S = 5 * 60
READY_KIND = "parlay_ready"
#: Every tier commits within about a minute of :45 (read Nov 30 to Dec 3: the latest 10:46:09).
READY_WAIT = timedelta(minutes=3)
#: Past this after its commit, a slot is never pushed (a deploy does not replay one).
READY_WINDOW = timedelta(hours=3)
#: The tickets counted: committed from a minute before the slot to 30 minutes after.
COUNT_FROM, COUNT_TO = timedelta(minutes=-1), timedelta(minutes=30)
_ORDER = [("safer", "sport"), ("mid", "sport"), ("lotto", "sport"), ("lotto", "cross_sport")]


def ready_link(key: tuple[date, str]) -> str:
    return f"{PAGE}?day={key[0].isoformat()}&slot={key[1]}"


def ready_message(key: tuple[date, str], counts: list[ledger.SlotCount]) -> push.Message:
    """'Parlays ready: 10:45' / '12 paper tickets · Safer 4 · Mid 4 · Lotto 3 · Lotto cross-sport 1'."""
    by = {(c.tier, c.scope): c.n for c in counts}
    keys = _ORDER + sorted(k for k in by if k not in _ORDER)
    parts = [f"{TIER_NAMES.get(t, t.title())}{' cross-sport' if s == 'cross_sport' else ''} {by[(t, s)]}"
             for t, s in keys if by.get((t, s))]
    total = sum(by.values())
    hour = parlay_slot.SLOT_HOURS[0] if key[1] == "am" else parlay_slot.SLOT_HOURS[1]
    return push.Message(
        kind=READY_KIND,
        title=f"Parlays ready: {hour}:{parlay_slot.COMMIT_MINUTE:02d}",
        body=" · ".join([f"{total} paper ticket{'' if total == 1 else 's'}", *parts]),
        deep_link=ready_link(key),
        tag=f"parlay-ready-{key[0].isoformat()}-{key[1]}",
    )


@dataclass(frozen=True)
class ReadyRun:
    job_note: str

    def __str__(self) -> str:
        return self.job_note


def _due_slot(now: datetime) -> tuple[date, str] | None:
    """The slot whose push window holds `now` (the windows never overlap)."""
    today = parlay_slot.slot_key(now)[0]
    for key in ((today, "pm"), (today, "am"), (today - timedelta(days=1), "pm")):
        at = parlay_slot.commit_at(key)
        if at + READY_WAIT <= now <= at + READY_WINDOW:
            return key
    return None


def ready_push_job(*, now: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
                   send: Callable[[push.Message], Any] | None = None) -> ReadyRun:
    """Pushes the due slot's tickets once. A failed send raises (job_health records
    it; the next run retries, because no sent notification exists)."""
    key = _due_slot(now())
    if key is None:
        return ReadyRun("no slot due")
    label = parlay_slot.slot_label(key)
    if ledger.notification_sent(READY_KIND, ready_link(key)):
        return ReadyRun(f"{label} already pushed")
    at = parlay_slot.commit_at(key)
    counts = ledger.parlay_slot_counts(at + COUNT_FROM, at + COUNT_TO)
    if not counts:
        return ReadyRun(f"{label}: no tickets")
    (send or push.send)(ready_message(key, counts))
    run = ReadyRun(f"pushed {label} ({sum(c.n for c in counts)} tickets)")
    log.info("parlay_ready_push: %s", run)
    return run
