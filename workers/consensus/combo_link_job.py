"""The kalshi_combo_link queue job (db/104): one "Get Kalshi link" tap.

The web inserts a kalshi_combo_links row for a parlay ticket (db/104) or a Bet
$X to win $Y ticket (db/106); its trigger queues ONE job_queue row
`kalshi_combo_link` {link_id}; the 10 s poller runs this. It reads the ticket's
legs, picks the Kalshi combo collection that takes them
(combo_link.py, from Kalshi's public collection list, read once a Chicago day),
and asks the one signer (venues/kalshi/combo_signer.py) to find or create the
combo. The answer is the combo's kalshi.com page; the owner buys there, or not,
by hand. Nothing here bets (CLAUDE.md §1's one exception, scoped to this call).

Settles once:
*   refused: a test ticket (Kalshi is never called for one), a leg missing its
    market, event or side, the key not set,
    no collection takes the legs, or Kalshi refused the combination;
*   failed: the key revoked or invalid (not a worker fault: no raise), or
    anything else, which raises after settling so job_health and the queue see
    it (a retry finds the row settled and does nothing).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Callable, Mapping, Protocol
from zoneinfo import ZoneInfo

import psycopg

from consensus import combo_link
from core import ledger
from core.jobs import describe
from venues.kalshi.combo_signer import ComboAuthError, ComboError, ComboLeg, ComboRefused, ComboSigner

log = logging.getLogger("valemont.consensus.combo_link")

OWNER_TZ = ZoneInfo("America/Chicago")
COLLECTIONS_PATH = "/multivariate_event_collections"
MAX_PAGES = 10
#: A retry (or a worker that died between the record and the settle) finds a
#: recorded call: Kalshi is never asked twice for one link. The owner's next
#: tap is a new link.
ASKED_ONCE = "Kalshi was asked once but its answer wasn't saved; tap Try again"
#: A leg without its market, event or side (db/106's guard refuses one on a
#: payout ticket; this is the job's own check, before any call).
LEGS_UNREADABLE = "the ticket's legs could not be read; build it on Kalshi leg by leg"
_cache: dict[date, list[Mapping[str, Any]]] = {}


class _Client(Protocol):
    def get(self, path: str, **params: Any) -> Any: ...


def _chicago_today() -> date:
    return datetime.now(OWNER_TZ).date()


def collections(client: _Client, today: date, *, fresh: bool = False) -> list[Mapping[str, Any]]:
    """Kalshi's open combo collections, read once per Chicago day (public, no key); `fresh` re-reads."""
    if today in _cache and not fresh:
        return _cache[today]
    out: list[Mapping[str, Any]] = []
    params: dict[str, Any] = {"status": "open"}
    for _ in range(MAX_PAGES):
        page = client.get(COLLECTIONS_PATH, **params)
        if not isinstance(page, dict) or not isinstance(page.get("multivariate_contracts"), list):
            raise RuntimeError("Kalshi's collection list carried no multivariate_contracts")
        out.extend(page["multivariate_contracts"])
        cursor = page.get("cursor")
        if not cursor:
            break
        params = {"status": "open", "cursor": cursor}
    else:
        raise RuntimeError(f"Kalshi's collection list ran past {MAX_PAGES} pages")
    _cache.clear()
    _cache[today] = out
    return out


@dataclass
class LinkRun:
    link_id: int
    outcome: str = "skipped"
    legs: int = 0
    collection: str | None = None
    url: str | None = None
    reason: str | None = None

    @property
    def job_note(self) -> str:
        if self.outcome == "answered":
            return f"kalshi link {self.link_id} answered: {self.legs} legs in {self.collection}"
        return f"kalshi link {self.link_id} {self.outcome}" + (f": {self.reason}" if self.reason else "")


def link_job(payload: Mapping[str, Any], *, signer_factory: Callable[[], ComboSigner | None] = ComboSigner.from_env,
             client: _Client | None = None, today: Callable[[], date] = _chicago_today,
             conn: psycopg.Connection | None = None) -> LinkRun:
    """One tap. `conn` exists for tests_live (one rolled-back transaction); production passes none."""
    link_id = int(payload["link_id"])
    run = LinkRun(link_id)
    db: dict[str, Any] = {} if conn is None else {"conn": conn}
    req = ledger.combo_link_request(link_id, **db)
    if req is None or req.status != "queued":
        run.reason = "gone" if req is None else f"already {req.status}"
        return run
    run.legs = len(req.legs)

    def settle(status: str, reason: str, **kw: Any) -> LinkRun:
        run.outcome, run.reason = status, reason
        ledger.combo_link_settle(link_id, status, reason, **kw, **db)
        log.info("%s", run.job_note)
        return run

    if req.is_test:
        return settle("refused", "test ticket: Kalshi is not called")
    if not req.legs or any(not l.get("market_ticker") or not l.get("event_ticker") or l.get("side") not in ("yes", "no")
                           for l in req.legs):
        return settle("refused", LEGS_UNREADABLE)
    try:
        signer = signer_factory()
    except ValueError as exc:  # the signer's own, plain words ("... is not an Ed25519 key"); never the key
        settle("failed", str(exc))
        raise
    except Exception as exc:
        settle("failed", describe(exc))
        raise
    if signer is None:
        return settle("refused", "Kalshi key not set")
    if ledger.combo_link_calls(link_id, **db):
        return settle("failed", ASKED_ONCE)
    legs = [ComboLeg(l["market_ticker"], l["event_ticker"], l["side"]) for l in req.legs]  # type: ignore[arg-type]
    try:
        if client is None:
            from venues.kalshi.client import KalshiClient
            client = KalshiClient()
        day = today()
        cached = day in _cache
        collection, why = combo_link.pick_collection(collections(client, day), legs)
        if collection is None and cached:  # Kalshi lists events during the day: re-read once before refusing
            collection, why = combo_link.pick_collection(collections(client, day, fresh=True), legs)
    except Exception as exc:
        settle("failed", f"could not read Kalshi's combo collections: {describe(exc)}")
        raise
    if collection is None:
        return settle("refused", why or combo_link.NO_COLLECTION)
    try:
        answer = signer.create_combo(
            collection, legs, record=lambda method, path: ledger.combo_link_record_call(link_id, method, path, req.is_test, **db))
    except ComboAuthError as exc:
        return settle("failed", "key revoked or invalid", http_status=exc.status)
    except ComboRefused as exc:
        return settle("refused", f"Kalshi: {exc.code}", http_status=exc.status, error_code=exc.code)
    except Exception as exc:
        settle("failed", describe(exc))
        raise
    run.collection, run.url = collection, combo_link.kalshi_url(answer.event_ticker)
    try:
        ledger.combo_link_answer(link_id, collection=collection, event=answer.event_ticker,
                                 market=answer.market_ticker, url=run.url, http_status=answer.http_status, **db)
    except Exception as exc:
        settle("failed", f"Kalshi answered but the link could not be saved: {describe(exc)}")
        raise
    run.outcome = "answered"
    log.info("%s", run.job_note)
    return run
