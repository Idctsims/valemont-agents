"""Cash-out alerts for the owner's open bets (db/113; the approved design is
docs/superpowers/specs/2026-12-28-early-payout-alerts-design.md).

    worth a look   the bet is worth 3 times what was put in (2, 3 or 5: the
                   owner's setting) and at least $3, then 2 and 4 times that.
                   Each multiple once per bet, ever.
    a good offer   Kalshi's posted price is at least 85% of that worth and twice
                   what was put in. Again only when it has grown by half.

Runs in the bets_live job after each pricing. Two pricings in a row must agree,
one of the bet's games must be on (or just over), nothing from 1 to 8 AM
Chicago, and at most 8 a night. It never says to sell: the owner decides, and
sells by hand in the Kalshi app.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Callable, Final, Mapping, Sequence
from urllib.parse import quote
from zoneinfo import ZoneInfo

from core import ledger, push
from sports import boxscore

log = logging.getLogger("valemont.bet_alerts")

KIND: Final = "bet_cash_out"
LEAST_WORTH: Final = 3.0
SHARE: Final = 0.85
OFFER_TIMES: Final = 2.0
GREW: Final = 1.5
A_NIGHT: Final = 8
QUIET_HOURS: Final = range(1, 8)
#: The pricing before must be this recent to count as the one before.
AGREE: Final = timedelta(minutes=7)
#: A game's last leg often decides the bet's worth: this long after it, the game still counts as on.
JUST_OVER: Final = timedelta(minutes=15)
#: After a push nobody received, before trying again.
AGAIN: Final = timedelta(minutes=5)
CHICAGO: Final = ZoneInfo("America/Chicago")


@dataclass(frozen=True)
class Seen:
    """An open bet as just priced. on: one of its games is under way. todo: its legs not in yet, least likely first."""

    ticker: str
    staked: float
    wins: float
    chance: float
    worth: float
    pays: float | None
    on: bool
    todo: tuple[tuple[str, str], ...]

    @property
    def times(self) -> float:
        return self.worth / self.staked if self.worth >= LEAST_WORTH else 0.0

    @property
    def offer(self) -> float:
        """Kalshi's price when it is a good one, else 0."""
        p = self.pays or 0.0
        return p if p + 1e-9 >= SHARE * self.worth and p + 1e-9 >= OFFER_TIMES * self.staked else 0.0


@dataclass(frozen=True)
class Alert:
    bet: Seen
    #: The multiple passed, and the offer: at least one.
    step: float | None
    offer: float | None


@dataclass
class Memory:
    """What one process remembers between runs."""

    last: dict[str, Seen] = field(default_factory=dict)
    at: datetime | None = None
    #: Pushed by this process: never again, even if writing it down failed.
    pushed: dict[str, tuple[float, float]] = field(default_factory=dict)
    wait: datetime | None = None


def due(b: Seen, before: Seen | None, first: int, stepped: float, offered: float) -> Alert | None:
    """What this pricing and the one before both say, less what was already said."""
    if before is None or not first or not b.on or not 0.0 < b.chance < 1.0:
        return None
    times = min(b.times, before.times) + 1e-9
    step = max((float(first * k) for k in (1, 2, 4) if times >= first * k), default=0.0)
    good = min(b.offer, before.offer)
    offer = b.offer if good and good + 1e-9 >= GREW * offered else 0.0
    return Alert(b, step if step > stepped else None, offer or None) if step > stepped or offer else None


# --------------------------------------------------------------------------- the words

def usd(x: float) -> str:
    return f"${x:,.2f}"


def pct(p: float) -> str:
    n = p * 100
    return "<1%" if n < 1 else ">99%" if n > 99 else f"{n:.1f}%".replace(".0%", "%") if n < 9.95 else f"{n:.0f}%"


def leg_words(title: str, side: str, count: Callable[[str, str], int | None] = lambda *_: None) -> str:
    """'Devin Booker 25+ points (19 so far)', 'Minnesota to win', 'under 211.5 points'."""
    t = re.sub(r"^Full Game:\s*|\s*\(Protected\)$|\?$", "", title.strip(), flags=re.I)
    yes = side == "yes"
    if m := re.fullmatch(r"(.+?): (\d+)\+ (.+)", t):
        who, need, stat = m[1], int(m[2]), m[3]
        n = count(who, stat)
        said = f"{need}+ {stat}" if yes else f"under {need} {stat}"
        return f"{who} {said}" + (f" ({n} so far)" if n is not None else "")
    if m := re.fullmatch(r"(.+?) wins by (?:over|more than) (\d+)(?:\.5)? (?:points|goals|runs)", t):
        return f"{m[1]} {'' if yes else 'not '}to win by {int(m[2]) + 1}+"
    if m := re.fullmatch(r"(.+?) wins", t):
        return f"{m[1]} {'' if yes else 'not '}to win"
    if m := re.fullmatch(r"(?:(.+?): )?(?:Will )?over ([\d.]+ \w+)(?: (?:be )?scored)?", t, flags=re.I):
        return f"{m[1] + ': ' if m[1] else ''}{'over' if yes else 'under'} {m[2]}"
    return t if yes else f"No: {t}"


def needs(b: Seen, legs: Mapping[str, ledger.AlertLeg], box: Callable[[str, str], Mapping[str, Mapping[str, str]]]) -> str:
    """'Needs: A, B and 3 more.' The least likely two by name."""
    said = []
    for m, side in b.todo[:2]:
        leg = legs.get(m)
        if leg is None or not leg.title:
            continue
        game = box(leg.path, leg.espn_id) if leg.live and leg.path and leg.espn_id and re.search(r": \d+\+ ", leg.title) else {}
        said.append(leg_words(leg.title, side, lambda who, stat: boxscore.so_far(game, who, stat)))
    more = len(b.todo) - len(said)
    if not said:
        return ""
    return f"Needs: {', '.join(said)}{f' and {more} more' if more else ''}."


def message(a: Alert, need: str = "") -> push.Message:
    b = a.bet
    if a.offer:
        title = f"Kalshi will pay {usd(a.offer)} now"
        body = f"Your {usd(b.wins)} bet is worth about {usd(b.worth)}. You put in {usd(b.staked)}."
    else:
        title = f"Your {usd(b.wins)} bet is {pct(b.chance)} to win"
        on_kalshi = f"Kalshi's offer is {usd(b.pays)}." if b.pays else "No offer on Kalshi yet."
        body = f"Worth about {usd(b.worth)}. You put in {usd(b.staked)}. {on_kalshi}" + (f"\n{need}" if need else "")
    return push.Message(kind=KIND, title=title, body=body, deep_link=f"/betting/mybets/{quote(b.ticker, safe='')}", tag=f"bet-{b.ticker}")


# --------------------------------------------------------------------------- one run

def run(mem: Memory, bets: Sequence[Seen], now: datetime, *, send: Callable[[push.Message], Any] | None = None,
        box: Callable[[str, str], Mapping[str, Mapping[str, str]]] | None = None) -> str:
    """Pushes what is due. Returns the job note's part, counts only."""
    before = mem.last if mem.at is not None and timedelta(0) < now - mem.at <= AGREE else {}
    mem.last, mem.at = {b.ticker: b for b in bets}, now
    mem.pushed = {t: v for t, v in mem.pushed.items() if t in mem.last}
    # 2 is the lowest first step there is: below it the database need not be asked.
    maybe = [b for b in bets if due(b, before.get(b.ticker), 2, *mem.pushed.get(b.ticker, (0.0, 0.0)))]
    if not maybe or now.astimezone(CHICAGO).hour in QUIET_HOURS or (mem.wait and now < mem.wait):
        return "alerts=0"
    st = ledger.bet_alert_state([b.ticker for b in maybe])
    found = []
    for b in maybe:
        said, own = st.said.get(b.ticker, (0.0, 0.0)), mem.pushed.get(b.ticker, (0.0, 0.0))
        a = due(b, before.get(b.ticker), st.first_step, max(said[0], own[0]), max(said[1], own[1]))
        if a:
            found.append((a, (max(said[0], own[0]), max(said[1], own[1]))))
    found.sort(key=lambda x: (x[0].offer is None, -x[0].bet.worth))
    found = found[:max(0, A_NIGHT - st.tonight)]
    if not found:
        return "alerts=0"

    games: dict[tuple[str, str], Mapping[str, Mapping[str, str]]] = {}

    def once(path: str, espn_id: str) -> Mapping[str, Mapping[str, str]]:
        k = (path, espn_id)
        if k not in games:
            games[k] = (box or boxscore.read)(path, espn_id)
        return games[k]

    legs = ledger.bet_alert_legs(sorted({m for a, _ in found if not a.offer for m, _ in a.bet.todo[:2]}))
    n = 0
    for a, (stepped, offered) in found:
        nid = _push(message(a, "" if a.offer else needs(a.bet, legs, once)), send or push.send)
        if nid is None:
            mem.wait = now + AGAIN
            return f"alerts={n}, one not delivered"
        n += 1
        mem.pushed[a.bet.ticker] = (a.step or stepped, a.offer or offered)
        ledger.bet_alert_save([{"ticker": a.bet.ticker, "kind": kind, "step": a.step if kind == "worth" else None,
                                "chance": min(0.999999, max(0.000001, round(a.bet.chance, 6))), "worth": round(a.bet.worth, 4),
                                "offer": round(a.bet.pays or 0.0, 4) or None,
                                "staked": a.bet.staked, "notification": nid}
                               for kind, on in (("worth", a.step), ("offer", a.offer)) if on])
    return f"alerts={n}"


def _push(m: push.Message, send: Callable[[push.Message], Any]) -> int | None:
    """The notification's id, or None when no device got it."""
    try:
        results = send(m)
    except push.PushError as exc:
        log.error("cash-out alert not sent: %s", exc)
        return None
    return next((r.notification_id for r in results if r.status != "failed"), None)
