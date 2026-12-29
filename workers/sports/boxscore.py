"""How many a player has so far, from ESPN's public summary of one game.

Used only to word a cash-out alert ("25+ points (19 so far)"), so a run reads
nothing until an alert is going out. The same counting as the web's statNow
(apps/web/src/lib/betting/parlays.ts). Never raises: no count, no words.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from typing import Any, Final, Mapping

from sports import espn

log = logging.getLogger("valemont.sports")
TIMEOUT_S: Final = 6

#: A stat, as Kalshi writes it: what to add up, each part from the first of its columns there is ("group:LABEL").
_PTS, _REB, _AST = (":PTS",), (":REB",), (":AST",)
_G = ("forwards:G", "defenses:G", "skaters:G")
_A = ("forwards:A", "defenses:A", "skaters:A")
COUNTS: Final[Mapping[str, tuple[tuple[str, ...], ...]]] = {
    "rebounds": (_REB,), "threes": ((":3PT",),), "steals": ((":STL",),), "blocks": ((":BLK",),),
    "assists": ((":AST", *_A),), "goals": (_G,), "saves": (("goalies:SV",),),
    "combined points, rebounds, and assists": (_PTS, _REB, _AST), "combined steals and blocks": ((":STL",), (":BLK",)),
    "receiving yards": (("receiving:YDS",),), "receptions": (("receiving:REC",),), "rushing yards": (("rushing:YDS",),),
    "passing yards": (("passing:YDS",),), "passing touchdowns": (("passing:TD",),), "rushing attempts": (("rushing:CAR",),),
}
#: A back with no catch has no receiving row: that is a zero, not a gap.
EITHER: Final[Mapping[str, tuple[str, str]]] = {
    "touchdowns": ("rushing:TD", "receiving:TD"), "rushing and receiving yards combined": ("rushing:YDS", "receiving:YDS")}


def norm(name: str) -> str:
    s = "".join(c for c in unicodedata.normalize("NFD", name) if not unicodedata.combining(c)).lower()
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", re.sub(r"[.'’]", "", s))
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _n(row: Mapping[str, str], keys: tuple[str, ...]) -> int | None:
    for k in keys:
        m = re.fullmatch(r"(-?\d+)(?:-\d+)?", row.get(k, ""))      # "2-3" is made-attempted
        if m:
            return int(m[1])
    return None


def players(summary: Any) -> dict[str, dict[str, str]]:
    """Each player's line, {"group:LABEL": value}, by normalized name."""
    out: dict[str, dict[str, str]] = {}
    for team in (summary.get("boxscore") or {}).get("players") or []:
        for g in team.get("statistics") or []:
            for a in g.get("athletes") or []:
                name = (a.get("athlete") or {}).get("displayName")
                if name:
                    row = out.setdefault(norm(name), {})
                    row |= {f"{(g.get('name') or '').lower()}:{label}": str(v) for label, v in zip(g.get("labels") or [], a.get("stats") or [])}
    return out


def so_far(box: Mapping[str, Mapping[str, str]], who: str, stat: str) -> int | None:
    row = box.get(norm(who))
    if not row:
        return None
    if stat in EITHER:
        return sum(_n(row, (k,)) or 0 for k in EITHER[stat])
    if stat == "points" and ":PTS" not in row:                      # hockey's points are goals and assists
        parts = [_n(row, _G), _n(row, _A)]
    else:
        parts = [_n(row, keys) for keys in ((_PTS,) if stat == "points" else COUNTS.get(stat, ()))]
    return None if not parts or None in parts else sum(p for p in parts if p is not None)


def read(path: str, espn_id: str) -> dict[str, dict[str, str]]:
    """One game's players, or {} when ESPN doesn't answer."""
    if not re.fullmatch(r"[a-z]+/[a-z0-9.-]+", path) or not espn_id.isdigit():
        return {}
    import httpx
    try:
        base, _, extra = espn.endpoints()
        r = httpx.get(f"{base}{path}/summary", params={"event": espn_id}, timeout=TIMEOUT_S,
                      headers={"User-Agent": espn.USER_AGENT, **extra})
        r.raise_for_status()
        return players(r.json())
    except Exception as exc:                                         # only the count is lost, never the alert
        log.warning("boxscore: %s %s not read (%s)", path, espn_id, type(exc).__name__)
        return {}
