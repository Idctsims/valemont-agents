"""The kalshi_account job (every 5 min): the owner's Kalshi account into My Bets.

Design: docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md §7. Reads with
the view-only key (account_reader.py), works each bet out (bets.py), and stores
through core/ledger.py. Nothing here bets.

One run is one complete read or nothing: every page is fetched and parsed first,
then trades, settlements, bets and the next start are written in one transaction.
A read cut short therefore starts again from the same place.

The key's scopes are checked before the first read of each Chicago day (and of
each process, and after any refusal). No key set: the job idles and says so.
The job's note carries counts, never an amount.
"""

from __future__ import annotations

import logging
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any, Final, Iterable, Mapping, Protocol, Sequence
from zoneinfo import ZoneInfo

from core import ledger
from venues.kalshi.account_reader import AccountAuthError, AccountError, AccountReader, AccountScopeError
from venues.kalshi.bets import Bet, Fill, Position, Settlement, work_out
from venues.kalshi.client import KalshiClient, KalshiError, KalshiNotFound

log = logging.getLogger("valemont.kalshi.account_job")

JOB: Final = "kalshi_account"
INTERVAL_S: Final = 300
OWNER_TZ: Final = ZoneInfo("America/Chicago")
#: Each read starts this far before the last one, so nothing late is missed.
FILLS_OVERLAP: Final = timedelta(hours=1)
SETTLEMENTS_OVERLAP: Final = timedelta(days=1)
#: Kalshi's public data answers for this many markets in one call.
BATCH: Final = 100
#: Per run: bets named, legs looked up, games named; and the calls spent on markets it left out.
WORDS_PER_RUN: Final = 500
LEGS_PER_RUN: Final = 1000
GAMES_PER_RUN: Final = 30
MAX_WORD_CALLS: Final = 40
RESULTS: Final = ("yes", "no", "scalar")
MICRO: Final = Decimal("0.000001")

_scopes_ok_on: date | None = None
#: Settled bets are worked out again once per process, so a corrected rule reaches them.
_worked_out = False


class _Public(Protocol):
    def get(self, path: str, **params: Any) -> Any: ...


# ------------------------------------------------------------------ Kalshi's rows

def _text(row: Mapping[str, Any], key: str, what: str) -> str:
    v = row.get(key)
    if not isinstance(v, str) or not v:
        raise AccountError(f"a Kalshi {what} has no {key}")
    return v


def _num(row: Mapping[str, Any], key: str, what: str) -> Decimal:
    try:
        v = Decimal(_text(row, key, what))
    except InvalidOperation:
        raise AccountError(f"a Kalshi {what}'s {key} is not a number") from None
    if not v.is_finite():
        raise AccountError(f"a Kalshi {what}'s {key} is not a number")
    return v


def _when(row: Mapping[str, Any], key: str, what: str) -> datetime:
    try:
        v = datetime.fromisoformat(_text(row, key, what).replace("Z", "+00:00"))
    except ValueError:
        raise AccountError(f"a Kalshi {what}'s {key} is not a time") from None
    return v if v.tzinfo else v.replace(tzinfo=UTC)


def _fill(r: Mapping[str, Any]) -> dict[str, Any]:
    side = _text(r, "outcome_side", "trade")
    if side not in ("yes", "no"):
        raise AccountError("a Kalshi trade's outcome_side is neither yes nor no")
    return {"id": _text(r, "fill_id", "trade"), "ticker": _text(r, "ticker", "trade"), "side": side,
            "count": _num(r, "count_fp", "trade"), "yes_price": _num(r, "yes_price_dollars", "trade"),
            "no_price": _num(r, "no_price_dollars", "trade"), "fee": _num(r, "fee_cost", "trade"),
            "at": _when(r, "created_time", "trade")}


def _settlement(r: Mapping[str, Any]) -> dict[str, Any]:
    result = r.get("market_result")
    if result not in ("yes", "no", "scalar", ""):
        raise AccountError("a Kalshi settlement's market_result is not one this knows")
    return {"ticker": _text(r, "ticker", "settlement"), "result": result,
            "yes_count": _num(r, "yes_count_fp", "settlement"), "no_count": _num(r, "no_count_fp", "settlement"),
            "revenue": _num(r, "revenue_dollars", "settlement"), "fee_cost": _num(r, "fee_cost", "settlement"),
            "at": _when(r, "settled_time", "settlement")}


def _positions(rows: Iterable[Mapping[str, Any]], *, settled: bool) -> dict[str, Position]:
    return {_text(r, "ticker", "position"): Position(
        contracts=_num(r, "position_fp", "position"), realised=_num(r, "realized_pnl_dollars", "position"),
        fees=_num(r, "fees_paid_dollars", "position"), settled=settled,
        at=_when(r, "last_updated_ts", "position")) for r in rows}


def _row(ticker: str, b: Bet) -> dict[str, Any]:
    staked, back = b.staked.quantize(MICRO), b.got_back.quantize(MICRO)
    return {"ticker": ticker, "side": b.side, "status": b.status, "contracts": b.contracts,
            "avg_price": None if b.avg_price is None else b.avg_price.quantize(MICRO), "staked": staked,
            "fees": b.fees.quantize(MICRO), "got_back": back, "realised": b.realised.quantize(MICRO),
            "profit": None if b.profit is None else back - staked, "at_risk": b.at_risk.quantize(MICRO),
            "to_win": b.to_win, "opened_at": b.opened_at, "closed_at": b.closed_at, "check": b.check}


# ------------------------------------------------------------------ what a market is

class _Words:
    """What markets are, from Kalshi's public data: in batches, then one by one for
    any the batch leaves out (settled long ago, or gone)."""

    def __init__(self, client: _Public) -> None:
        self.client, self.calls = client, 0

    def _ask(self, path: str, key: str) -> Mapping[str, Any] | None:
        self.calls += 1
        try:
            body = self.client.get(path)
        except KalshiNotFound:
            return None
        got = body.get(key) if isinstance(body, dict) else None
        if not isinstance(got, dict):
            raise KalshiError(f"{path}: no {key}")
        return got

    def _batch(self, path: str, tickers: Sequence[str]) -> dict[str, Mapping[str, Any]]:
        body = self.client.get(path, tickers=",".join(tickers), limit=1000)
        got = body.get("markets") if isinstance(body, dict) else None
        if not isinstance(got, list):
            raise KalshiError(f"{path}: no markets")
        want = set(tickers)
        return {m["ticker"]: m for m in got if isinstance(m, dict) and m.get("ticker") in want}

    def markets(self, tickers: Sequence[str]) -> dict[str, Mapping[str, Any] | None]:
        """Up to BATCH tickers. None: Kalshi has no such market. Left out: not asked this run."""
        found: dict[str, Mapping[str, Any] | None] = dict(self._batch("/markets", tickers))
        old = [t for t in tickers if t not in found]
        if old:
            found |= self._batch("/historical/markets", old)
        for t in old:
            if t not in found and self.calls < MAX_WORD_CALLS:
                found[t] = self._ask(f"/markets/{t}", "market") or self._ask(f"/historical/markets/{t}", "market")
        return found

    def game(self, event: str) -> str | None:
        return _short((self._ask(f"/events/{event}", "event") or {}).get("title"))


def _describe(ticker: str, m: Mapping[str, Any]) -> dict[str, Any]:
    combo = bool(m.get("mve_collection_ticker") or m.get("mve_selected_legs"))
    misses = m.get("allowed_leg_misses")
    return {"ticker": ticker, "event": m.get("event_ticker") or None, "combo": combo,
            "legs": [{"m": leg["market_ticker"], "e": leg.get("event_ticker"), "s": leg.get("side")}
                     for leg in (m.get("mve_selected_legs") or [])] if combo else [],
            "title": None if combo else _short(m.get("title")),
            "yes_label": None if combo else _short(m.get("yes_sub_title")),
            "no_label": None if combo else _short(m.get("no_sub_title")),
            "misses": misses if combo and isinstance(misses, int) else None}


def _leg(ticker: str, m: Mapping[str, Any]) -> dict[str, Any]:
    """A result counts only once Kalshi has paid on it: before that it can still be disputed."""
    over = m.get("result") in RESULTS and m.get("status") in ("finalized", "settled")
    at = m.get("settlement_ts")
    return {"ticker": ticker, "event": m.get("event_ticker") or None,
            # The full title: the short label drops the stat ("Sam Carter: 4+") and the period.
            "title": _short(m.get("title") or m.get("yes_sub_title")), "result": m["result"] if over else None,
            "final": (_short(m.get("expiration_value")) or "")[:300] or None if over else None,
            "at": _when(m, "settlement_ts", "market") if over and isinstance(at, str) and at else None}


def _short(s: Any) -> str | None:
    return s.strip()[:500] or None if isinstance(s, str) else None


def _name_new(words: _Words) -> tuple[int, int]:
    """(bets named, left for next time)."""
    todo, named = ledger.my_bets_undescribed(WORDS_PER_RUN), 0
    for i in range(0, len(todo), BATCH):
        try:
            for ticker, m in words.markets(todo[i:i + BATCH]).items():
                ledger.my_bets_describe(_describe(ticker, m or {}))
                named += 1
        except (KalshiError, KeyError, TypeError) as exc:
            log.warning("my bets: could not name some markets yet: %s", type(exc).__name__)
    return named, len(todo) - named


def _legs(words: _Words) -> tuple[int, int]:
    """(legs looked up, of them settled): each leg's words and, once over, its result."""
    todo, seen, over = ledger.my_bet_legs_due(LEGS_PER_RUN), 0, 0
    for i in range(0, len(todo), BATCH):
        try:
            rows = [_leg(t, m or {}) for t, m in words.markets(todo[i:i + BATCH]).items()]
            ledger.my_bet_legs_save(rows)
            seen += len(rows)
            over += sum(r["result"] is not None for r in rows)
        except (AccountError, KalshiError, TypeError) as exc:
            log.warning("my bets: could not look some legs up yet: %s", type(exc).__name__)
    return seen, over


def _games(words: _Words) -> int:
    """Names for the games this app does not follow itself."""
    named = 0
    for event in ledger.my_bet_games_due(GAMES_PER_RUN):
        try:
            ledger.my_bet_game_save(event, words.game(event) or "")
            named += 1
        except KalshiError as exc:
            log.warning("my bets: could not name a game yet: %s", type(exc).__name__)
            break
    return named


# ------------------------------------------------------------------ the job

def _read(reader: AccountReader, state: ledger.MyBetsState, now: datetime
          ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Position]]:
    global _scopes_ok_on
    today = now.astimezone(OWNER_TZ).date()
    if _scopes_ok_on != today:
        reader.check_scopes()
        _scopes_ok_on = today
    first = state.backfilled_at is None
    since = None if first or state.fills_from is None else int((state.fills_from - FILLS_OVERLAP).timestamp())
    paid_since = None if first or state.settlements_from is None \
        else int((state.settlements_from - SETTLEMENTS_OVERLAP).timestamp())
    fills = [_fill(r) for r in reader.archived_fills()] if first else []
    fills += [_fill(r) for r in reader.fills(min_ts=since)]
    settlements = [_settlement(r) for r in reader.settlements(min_ts=paid_since)]
    positions: dict[str, Position] = {}
    if first:
        positions |= _positions(reader.archived_positions(), settled=True)
        positions |= _positions(reader.positions(settled=True), settled=True)
    positions |= _positions(reader.positions(), settled=False)
    return fills, settlements, positions


def account_job(*, reader: AccountReader | None = None, client: _Public | None = None, now: datetime | None = None) -> str:
    global _scopes_ok_on, _worked_out
    now = now or datetime.now(UTC)
    try:
        reader = reader or AccountReader.from_env()
        if reader is None:
            ledger.my_bets_status("not_connected", None)
            return "idle: the Kalshi read key is not set"
        fills, settlements, positions = _read(reader, ledger.my_bets_state(), now)
    except (AccountAuthError, AccountScopeError, ValueError) as exc:
        _scopes_ok_on = None
        ledger.my_bets_status("refused", str(exc))
        raise
    except AccountError as exc:
        ledger.my_bets_status("failed", str(exc))
        raise

    checks = 0
    again = set() if _worked_out else ledger.my_bets_settled()

    def work(touched: set[str], load: Any) -> Sequence[Mapping[str, Any]]:
        nonlocal checks
        held = {t for t, p in positions.items() if not p.settled and p.contracts != 0}
        tickers = touched | held | again
        by, paid = load(tickers)
        rows = []
        for t in sorted(tickers):
            mine = [Fill(*r) for r in by.get(t, [])]
            s = Settlement(*paid[t]) if t in paid else None
            p = positions.get(t)
            if not mine and s is None and p is None:
                continue
            bet = work_out(mine, s, p)
            checks += bet.check is not None
            rows.append(_row(t, bet))
        return rows

    new_fills, new_settlements, changed = ledger.my_bets_save(fills, settlements, now, work)
    _worked_out = True
    words = _Words(client or KalshiClient())       # none of this fails the read: a bet shows by its ticker meanwhile
    named, unnamed = _name_new(words)
    legs, over = _legs(words)
    games = _games(words)
    return (f"trades={new_fills} new, settled={new_settlements} new, bets changed={changed}, check={checks}, "
            f"named={named}, unnamed={unnamed}, legs={legs} ({over} settled), games={games}")
