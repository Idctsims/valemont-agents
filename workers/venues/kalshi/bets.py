"""What one Kalshi market cost the owner, returned and made (My Bets design §6).

Pure arithmetic on the account's own trades, settlement and position; Decimal
throughout. No I/O, no SQL.

    staked    every contract bought x its price, plus every fee on the market
    got_back  what sales brought in, plus what Kalshi paid at settlement
    profit    got_back - staked, once the bet is over; None while it is open, or
              when the trades on hand do not explain what Kalshi says was held

Kalshi records a trade's direction only, so selling YES and buying NO look the
same. A trade against what is held closes that first, at the held side's price;
the rest opens the other side.

A settlement's counts are everything traded each way, sold contracts included,
and Kalshi pays only what was still held (read on 2026-12-28). Were an event
ever to pay both sides in full, each pair's $1 is already in the closing trade's
price, so it comes off. A payout that is neither gets no profit and a check.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Final, Literal, Sequence

__all__ = ["Bet", "Fill", "Position", "Settlement", "work_out"]

Side = Literal["yes", "no"]
ZERO: Final = Decimal(0)
CENT: Final = Decimal("0.01")


@dataclass(frozen=True)
class Fill:
    id: str
    ticker: str
    side: Side
    count: Decimal
    yes_price: Decimal
    no_price: Decimal
    fee: Decimal
    at: datetime


@dataclass(frozen=True)
class Settlement:
    ticker: str
    result: str
    yes_count: Decimal
    no_count: Decimal
    revenue: Decimal
    at: datetime


@dataclass(frozen=True)
class Position:
    """Kalshi's own view: contracts + for YES, - for NO; realised before fees."""
    contracts: Decimal
    realised: Decimal
    fees: Decimal
    settled: bool
    at: datetime


@dataclass(frozen=True)
class Bet:
    side: Side | None
    contracts: Decimal
    avg_price: Decimal | None
    staked: Decimal
    fees: Decimal
    got_back: Decimal
    realised: Decimal
    profit: Decimal | None
    at_risk: Decimal
    to_win: Decimal
    status: Literal["open", "sold", "won", "lost", "settled"]
    opened_at: datetime | None
    closed_at: datetime | None
    check: str | None


def _n(x: Decimal) -> str:
    return format(x.normalize(), "f")


def work_out(fills: Sequence[Fill], settlement: Settlement | None, position: Position | None) -> Bet:
    if not fills and settlement is None and position is None:
        raise ValueError("work_out: no trade, settlement or position")
    side: Side | None = None
    held = cost = held_fees = ZERO              # what is held now, and what it cost
    bought = bought_cost = fees = got_back = realised = ZERO
    last: datetime | None = None
    ordered = sorted((f for f in fills if f.count > 0), key=lambda f: (f.at, f.id))
    for f in ordered:
        left, fees, last = f.count, fees + f.fee, f.at
        if held > 0 and f.side != side:
            n = min(left, held)
            sale = n * (f.yes_price if side == "yes" else f.no_price)
            part = n / held
            realised += sale - cost * part - held_fees * part - f.fee * n / f.count
            got_back += sale
            cost, held_fees, held, left = cost * (1 - part), held_fees * (1 - part), held - n, left - n
        if left > 0:
            price = f.yes_price if f.side == "yes" else f.no_price
            side, held = f.side, held + left
            cost, held_fees = cost + left * price, held_fees + f.fee * left / f.count
            bought, bought_cost = bought + left, bought_cost + left * price

    signed = held if side == "yes" else -held
    staked, at_risk = bought_cost + fees, cost + held_fees
    check: str | None = None
    explained = True
    status: Literal["open", "sold", "won", "lost", "settled"]
    closed_at: datetime | None

    if settlement is not None:
        s = settlement
        pairs = min(s.yes_count, s.no_count)
        full = {"yes": s.yes_count, "no": s.no_count}.get(s.result)     # None: scalar or a fair price
        paid_twice = full is not None and pairs > 0 and s.revenue == full
        got_back += s.revenue - (pairs if paid_twice else 0)
        closed_at, at_risk = s.at, ZERO
        status = "settled"
        if ordered and held == 0 and s.yes_count == s.no_count and s.revenue == 0:
            status, closed_at = "sold", last
        elif s.result in ("yes", "no") and held > 0:
            status = "won" if s.result == side else "lost"
        if s.yes_count - s.no_count != signed:
            explained = False
            check = "some trades are missing" if not ordered else (
                f"Kalshi settled {_n(abs(s.yes_count - s.no_count))} contracts; our trades show {_n(held)}")
        elif full is not None and s.revenue not in (full, full - pairs):
            explained = False
            check = f"Kalshi paid ${s.revenue:.2f}, which its {_n(full - pairs)} winning contracts don't explain"
    elif position is not None and position.settled and held > 0:
        # Archived without a settlement row: Kalshi's own realised profit is all there is.
        status, closed_at, at_risk = "settled", position.at, ZERO
        got_back = bought_cost + position.realised
    elif position is not None and position.settled and not ordered:
        status, closed_at = "settled", position.at
        explained, check = False, "Kalshi no longer lists its trades"
    elif held > 0 or not ordered:
        status, closed_at = "open", None
    else:
        status, closed_at = "sold", last

    if position is not None and not position.settled and settlement is None:
        if position.contracts != signed:
            explained = False
            check = f"Kalshi shows {_n(abs(position.contracts))} contracts; our trades show {_n(held)}"
        elif abs(position.fees - fees) > CENT:
            check = f"Kalshi shows ${position.fees:.2f} in fees; our trades show ${fees:.2f}"
        elif held == 0 and abs(position.realised - (got_back - bought_cost)) > CENT:
            check = f"Kalshi shows ${position.realised:.2f} profit before fees; we get ${got_back - bought_cost:.2f}"

    profit = got_back - staked if status != "open" and explained else None
    return Bet(side=side, contracts=held if status == "open" else bought,
               avg_price=bought_cost / bought if bought else None, staked=staked, fees=fees, got_back=got_back,
               realised=realised if status == "open" else (profit if profit is not None else ZERO), profit=profit,
               at_risk=at_risk, to_win=held if status == "open" else ZERO, status=status,
               opened_at=ordered[0].at if ordered else None, closed_at=closed_at, check=check)
