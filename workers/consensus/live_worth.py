"""What an open parlay is worth while its games are on (My Bets, live; db/112).

    each leg's live Kalshi price -> its chance -> per game, legs that move
    together (combo.structure, the same table the parlay pricer uses) -> the
    chance every leg hits -> times what the bet pays

Pure: live_job.py reads the prices and writes the answers. The pricer's own
simulation counts hits, so a 50-leg parlay needs millions of draws to see one.
Here each draw is weighted instead (Genz's sequential method): every draw counts,
and the same legs always use the same draws, so a number moves only when a
price does.

The correlations were set for games not yet started. During a game they are an
approximation; a leg already in, or out, drops out of them entirely.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, replace
from typing import Any, Final, Mapping, Sequence

from consensus import correlation as cr
from consensus.combo import LegIn, Structure, structure

DRAWS: Final = 1500
#: A bid and ask further apart than this say nothing about the chance.
MAX_GAP: Final = 0.20
#: Kalshi's fee for selling into a posted price: 0.07 x p x (1 - p) a contract.
FEE: Final = 0.07
OVER: Final = ("closed", "determined", "disputed", "amended", "finalized", "settled")


def _num(v: Any) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def yes_chance(m: Mapping[str, Any]) -> tuple[float | None, bool]:
    """(YES's chance from a Kalshi market, is it over). None: the price says nothing."""
    result = m.get("result")
    if m.get("status") in OVER and result in ("yes", "no"):
        return (1.0 if result == "yes" else 0.0), True
    if result == "scalar":
        v = m.get("settlement_value_dollars")
        return (min(1.0, max(0.0, _num(v))), True) if v not in (None, "") else (None, True)
    bid, ask = _num(m.get("yes_bid_dollars")), _num(m.get("yes_ask_dollars"))
    ask = ask if 0.0 < ask <= 1.0 else 1.0
    if (bid <= 0.0 and ask >= 1.0) or ask < bid or ask - bid > MAX_GAP:
        return None, False
    # Never certain while it can still be traded.
    return min(0.995, max(0.005, (bid + ask) / 2)), False


def pays_now(m: Mapping[str, Any], side: str, contracts: float) -> float | None:
    """What selling the whole bet into the posted price would pay, after Kalshi's fee. None: no such price."""
    if m.get("status") not in ("active", "open"):
        return None
    if side == "yes":
        bid, size = _num(m.get("yes_bid_dollars")), _num(m.get("yes_bid_size_fp"))
    else:
        bid, size = _num(m.get("no_bid_dollars")), _num(m.get("yes_ask_size_fp"))
    if not 0.0 < bid < 1.0 or size + 1e-9 < contracts:
        return None
    return max(0.0, contracts * (bid - FEE * bid * (1.0 - bid)))


def _groups(sigma: Sequence[Sequence[float]]) -> list[list[int]]:
    """Latents that touch each other, straight or through another."""
    left, out = set(range(len(sigma))), []
    while left:
        todo, got = [min(left)], set()
        while todo:
            i = todo.pop()
            if i in got:
                continue
            got.add(i)
            todo += [j for j in left if j not in got and abs(sigma[i][j]) > 1e-9]
        left -= got
        out.append(sorted(got))
    return out


def weighted(los: Sequence[float], his: Sequence[float], sigma: Sequence[Sequence[float]], keys: Sequence[str],
             draws: int = DRAWS) -> float:
    """P(every lo < X <= hi), X ~ N(0, sigma): each draw stays inside, weighted by how likely that was."""
    k = len(los)
    low = cr.cholesky(sigma) or cr.cholesky(cr.shrunk(sigma, 0.999))
    if low is None:
        return math.prod(cr.Phi(h) - cr.Phi(lo) for lo, h in zip(los, his))
    rng, total = random.Random(cr.seed_of(keys)), 0.0
    for n in range(draws):
        e, w = [0.0] * k, 1.0
        for i in range(k):
            row = low[i]
            mean = sum(row[j] * e[j] for j in range(i) if row[j])
            a, b = cr.Phi((los[i] - mean) / row[i]), cr.Phi((his[i] - mean) / row[i])
            w *= b - a
            if w <= 0.0:
                break
            u = (n + rng.random()) / draws if i == 0 else rng.random()    # the first one spread evenly
            e[i] = cr.Phi_inv(min(1 - 1e-12, max(1e-12, a + u * (b - a))))
        total += w
    return min(1.0, max(0.0, total / draws))


def _joint(s: Structure, keys: Sequence[str]) -> float:
    p = 1.0
    for g in _groups(s.sigma):
        if len(g) == 1:
            p *= s.qs[g[0]]
            continue
        los, his = [s.los[i] for i in g], [s.his[i] for i in g]
        sub = [[s.sigma[i][j] for j in g] for i in g]
        q = cr.rect2(los[0], his[0], los[1], his[1], sub[0][1]) if len(g) == 2 else weighted(los, his, sub, keys)
        # However they move together, all of them can't beat the least likely one.
        p *= min(max(0.0, q), min(s.qs[i] for i in g))
    return p


def game_chance(legs: Sequence[LegIn], t: cr.RhoTable) -> float:
    """One game's legs, all of them hitting. A leg the pricer refuses beside the others (one player's points
    and points + rebounds, or live prices that disagree for a moment) counts on its own."""
    keys = [f"{x.market_ticker}:{x.side}" for x in legs]
    if len(legs) == 1:
        return legs[0].p
    try:
        return _joint(structure(legs, t), keys)
    except cr.Refused:
        pass
    kept: list[LegIn] = []
    alone = 1.0
    for x in legs:
        try:
            structure([*kept, x], t)
            kept.append(x)
        except cr.Refused:
            alone *= x.p
    return alone * (_joint(structure(kept, t), keys) if kept else 1.0)


@dataclass(frozen=True)
class Leg:
    """A leg of an open bet: its market, the event it is on, the side taken."""

    m: str
    e: str
    s: str

    @property
    def game(self) -> str:
        parts = self.e.split("-")
        return parts[1] if len(parts) > 1 else self.e


class Pricer:
    """Remembers each game's answer until one of its prices moves."""

    def __init__(self, table: cr.RhoTable) -> None:
        self.table = table
        self._seen: dict[tuple[tuple[str, str, float], ...], float] = {}

    def chance(self, legs: Sequence[Leg], p: Mapping[tuple[str, str], float], board: Mapping[str, LegIn]) -> float:
        """Every leg hitting, from each leg's own chance (p, by market and side)."""
        out, games = 1.0, {}
        for x in legs:
            q = p[x.m, x.s]
            if q <= 0.0:
                return 0.0
            row = board.get(x.m)
            if q >= 1.0:
                continue
            if row is None or row.payout != "binary":
                out *= q
            else:
                games.setdefault(row.game_ticker, []).append(replace(row, side=x.s, p_yes=q if x.s == "yes" else 1 - q))
        for rows in games.values():
            rows.sort(key=lambda r: (r.market_ticker, r.side))
            key = tuple((r.market_ticker, r.side, round(r.p, 4)) for r in rows)
            if key not in self._seen:
                if len(self._seen) > 400:
                    self._seen.clear()
                self._seen[key] = game_chance(rows, self.table)
            out *= self._seen[key]
        return out
