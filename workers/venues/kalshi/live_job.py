"""The bets_live job (every minute): what the owner's open bets are worth right now (db/112).

Kalshi's public prices only: no account key, and nothing here bets. For each open
bet: every leg's live chance, the chance of the whole bet (consensus/live_worth.py),
what that is worth, and what selling into Kalshi's posted price would pay, when
there is one. Also the plays that moved the owner's money. Then the cash-out
alerts (consensus/bet_alerts.py), after the prices are saved.

One small read of the database a run; the bets themselves are read again only
when they change. With no game under way it prices every five minutes. The job's
note carries counts, never an amount.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Mapping, Sequence

from consensus import bet_alerts, correlation as cr
from consensus.combo import LegIn
from consensus.combo_job import leg_rows
from consensus.live_worth import Leg, Pricer, pays_now, yes_chance
from core import ledger
from venues.kalshi.account_job import BATCH, _Public
from venues.kalshi.client import KalshiClient, KalshiError

log = logging.getLogger("valemont.kalshi.live_job")

JOB: Final = "bets_live"
INTERVAL_S: Final = 60
QUIET: Final = timedelta(minutes=5)
BOARD_AGAIN: Final = timedelta(minutes=30)
#: A play is worth a line when it moved the bets by this much, and the leg's own chance by STEP.
MOVED: Final = 0.25
MOVED_SHARE: Final = 0.05
STEP: Final = 0.05
#: A new point on a bet's line: this much, or this share of what it was worth.
POINT: Final = 0.02
POINT_SHARE: Final = 0.02
PAID: Final = ("finalized", "settled")

Key = tuple[str, str]


@dataclass(frozen=True)
class OpenBet:
    ticker: str
    side: str
    contracts: float
    legs: tuple[Leg, ...]
    misses: int
    staked: float = 0.0
    wins: float = 0.0


@dataclass
class State:
    """What one process remembers between runs."""

    version: str | None = None
    bets: list[OpenBet] = field(default_factory=list)
    board: dict[str, LegIn] = field(default_factory=dict)
    asked: dict[str, datetime] = field(default_factory=dict)
    over: dict[str, Mapping[str, Any]] = field(default_factory=dict)
    p: dict[Key, float] = field(default_factory=dict)
    mark: dict[Key, float] = field(default_factory=dict)
    worth: dict[str, float] = field(default_factory=dict)
    point: dict[str, tuple[float, bool]] = field(default_factory=dict)
    priced_at: datetime | None = None
    pricer: Pricer | None = None
    landed_at: dict[Key, datetime] = field(default_factory=dict)
    alerts: bet_alerts.Memory = field(default_factory=bet_alerts.Memory)


_state = State()


def _load(s: State) -> None:
    version = ledger.my_bets_live_version()
    if version == s.version:
        return
    first = s.version is None
    s.bets = [OpenBet(t, side, float(n), tuple(Leg(x["m"], x.get("e") or x["m"], x.get("s") or "yes") for x in legs), misses or 0, float(risk or 0), float(wins or 0))
              for t, side, n, legs, misses, risk, wins in ledger.my_bets_live_open() if side and legs]
    if first:
        for ticker, worth, pays, legs in ledger.my_bets_live_last():
            for k, q in legs.items():
                m, _, side = k.rpartition(":")
                s.p[m, side] = s.mark[m, side] = float(q)
            if worth is not None:
                s.worth[ticker] = float(worth)
                s.point[ticker] = (float(worth), pays is not None)
    legs = {x.m for b in s.bets for x in b.legs}          # nothing about a finished bet is kept
    s.board, s.asked, s.over = ({k: v for k, v in d.items() if k in legs} for d in (s.board, s.asked, s.over))
    s.p, s.mark, s.landed_at = ({k: v for k, v in d.items() if k[0] in legs} for d in (s.p, s.mark, s.landed_at))
    s.version, s.priced_at = version, None


def _markets(client: _Public, tickers: Sequence[str]) -> dict[str, Mapping[str, Any]]:
    out: dict[str, Mapping[str, Any]] = {}
    for i in range(0, len(tickers), BATCH):
        want = tickers[i:i + BATCH]
        body = client.get("/markets", tickers=",".join(want), limit=1000)
        got = body.get("markets") if isinstance(body, dict) else None
        if not isinstance(got, list):
            raise KalshiError("/markets: no markets")
        out |= {m["ticker"]: m for m in got if isinstance(m, dict) and m.get("ticker") in want}
    return out


def _board(s: State, tickers: set[str], now: datetime) -> None:
    """Which player, stat and game each leg is, from the board. Kept after the board drops the game."""
    todo = sorted(t for t in tickers if t not in s.board and now - s.asked.get(t, now - 2 * BOARD_AGAIN) >= BOARD_AGAIN)
    if todo:
        s.board |= leg_rows(ledger.combo_legs(todo))
        s.asked |= {t: now for t in todo}


def _under_way(s: State, now: datetime) -> bool:
    legs = {x.m for b in s.bets for x in b.legs} - set(s.over)
    starts = [s.board[m].starts_at if m in s.board else None for m in legs]
    return any(at is None or at <= now for at in starts)


def live_job(*, client: _Public | None = None, now: datetime | None = None, state: State | None = None) -> str:
    s, now = state or _state, now or datetime.now(UTC)
    _load(s)
    if not s.bets:
        return "idle: no open bets"
    legs = {x.m for b in s.bets for x in b.legs}
    _board(s, legs, now)
    if s.priced_at and now - s.priced_at < QUIET and not _under_way(s, now):
        return f"quiet: {len(s.bets)} open, no game under way"
    s.pricer = s.pricer or Pricer(cr.load_table())
    markets = _markets(client or KalshiClient(), sorted((legs | {b.ticker for b in s.bets}) - set(s.over)))
    s.over |= {t: m for t, m in markets.items() if t in legs and m.get("status") in PAID and m.get("result")}

    before, landed, unknown = dict(s.worth), {}, 0
    for b in s.bets:
        for x in b.legs:
            m = s.over.get(x.m) or markets.get(x.m)
            yes, done = yes_chance(m) if m else (None, False)
            if yes is not None:                        # a price that says nothing leaves the last one standing
                was, q = s.p.get((x.m, x.s)), yes if x.s == "yes" else 1.0 - yes
                s.p[x.m, x.s] = q
                if q >= 1.0 and was is not None and was < 1.0:
                    s.landed_at[x.m, x.s] = now
            if done and yes in (0.0, 1.0):
                landed[x.m, x.s] = s.p[x.m, x.s] == 1.0

    rows, points = [], []
    for b in s.bets:
        have = {f"{x.m}:{x.s}": round(s.p[x.m, x.s], 4) for x in b.legs if (x.m, x.s) in s.p}
        chance = worth = None
        if len(have) == len({(x.m, x.s) for x in b.legs}) and b.misses == 0:
            chance = s.pricer.chance(b.legs, s.p, s.board)
            # A single market's leg already is the side held; No on a combo wins when any leg misses.
            if b.side == "no" and not (len(b.legs) == 1 and b.legs[0].m == b.ticker):
                chance = 1.0 - chance
            worth = chance * b.contracts
        else:
            unknown += 1
        pays = pays_now(markets[b.ticker], b.side, b.contracts) if b.ticker in markets else None
        rows.append({"ticker": b.ticker, "chance": None if chance is None else round(chance, 6),
                     "worth": None if worth is None else round(worth, 4), "pays": None if pays is None else round(pays, 4), "legs": have})
        if worth is not None:
            last = s.point.get(b.ticker)
            if last is None or abs(worth - last[0]) >= max(POINT, POINT_SHARE * last[0]) or last[1] != (pays is not None):
                points.append(rows[-1])
                s.point[b.ticker] = (worth, pays is not None)
            s.worth[b.ticker] = worth

    moments = _moments(s, before, landed)
    ledger.my_bets_live_save(rows, points, moments)
    s.priced_at = now
    alerts = bet_alerts.run(s.alerts, _seen(s, rows, now), now)      # last: if it fails, the prices are already saved
    return (f"open={len(s.bets)}, legs={len(legs)} ({len(s.over)} over), no price={unknown}, "
            f"offers={sum(r['pays'] is not None for r in rows)}, points={len(points)}, plays={len(moments)}, {alerts}")


def _seen(s: State, rows: Sequence[Mapping[str, Any]], now: datetime) -> list[bet_alerts.Seen]:
    """The priced bets, as the alerts read them."""
    def on(k: Key) -> bool:
        if s.p.get(k) == 1.0:
            return k in s.landed_at and now - s.landed_at[k] <= bet_alerts.JUST_OVER
        at = s.board[k[0]].starts_at if k[0] in s.board else None
        return at is None or at <= now

    out = []
    for b, r in zip(s.bets, rows):
        if r["worth"] is None or b.staked <= 0:
            continue
        keys = list(dict.fromkeys((x.m, x.s) for x in b.legs))
        todo = tuple(sorted((k for k in keys if s.p[k] < 1.0), key=lambda k: s.p[k]))
        out.append(bet_alerts.Seen(b.ticker, b.staked, b.wins, r["chance"], r["worth"], r["pays"], any(map(on, keys)),
                                   todo if b.side == "yes" or len(b.legs) == 1 else ()))    # No on a combo needs a miss, not these
    return out


def _moments(s: State, before: Mapping[str, float], landed: Mapping[Key, bool]) -> list[dict[str, Any]]:
    """The legs that moved the owner's money since each last had a line, or that came in or went out."""
    riding: dict[Key, list[OpenBet]] = {}
    for b in s.bets:
        if b.side == "yes":
            for x in b.legs:
                riding.setdefault((x.m, x.s), []).append(b)
    floor = max(MOVED, MOVED_SHARE * sum(s.worth.get(b.ticker, 0.0) for b in s.bets))
    out = []
    for k, bets in riding.items():
        q = s.p.get(k)
        if q is None:
            continue
        was = s.mark.setdefault(k, q)
        if q == was:
            continue
        # This leg's own part of the change: the bet's other legs held where they are now.
        moved = sum(-before.get(b.ticker, 0.0) if q <= 0.0 else s.worth.get(b.ticker, 0.0) * (1.0 - was / q) for b in bets)
        kind = ("in" if landed[k] else "out") if k in landed else "up" if q > was else "down"
        if k in landed:
            if abs(moved) < 0.005:
                s.mark[k] = q
                continue
        elif abs(q - was) < STEP or abs(moved) < floor:
            continue
        out.append({"leg": k[0], "side": k[1], "kind": kind, "was": round(was, 4), "chance": round(q, 4), "moved": round(moved, 4)})
        s.mark[k] = q
    return out
