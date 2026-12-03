"""Which Kalshi combo collection takes a parlay ticket's legs, and the combo's page.

Pure: no network, no database. The collection list is Kalshi's public
`GET /multivariate_event_collections?status=open` (`multivariate_contracts`),
read by combo_link_job.py. The rules, from that list's own fields:

*   a collection takes a ticket only if every leg's event is one of its
    `associated_events`;
*   `size_min` / `size_max` bound the legs (a `size_max` of 0 = no cap);
*   `is_all_yes`: YES legs only; an event's `is_yes_only`: YES legs only on it;
*   an event's `size_max` caps the legs from that event (absent = no cap);
    `is_single_market_per_event` caps every event at one.

Several collections take the same events (read 2026-12-03: all three listed
took the same 2,504). The sports collection (series `KXMVESPORTS…`) is
preferred, then the lexically first ticker, so the choice is deterministic.
"""

from __future__ import annotations

from collections import Counter
from typing import Any, Final, Mapping, Sequence

from venues.kalshi.combo_signer import ComboLeg

__all__ = ["kalshi_url", "pick_collection", "NO_COLLECTION"]

NO_COLLECTION: Final = "no Kalshi combo collection takes these legs"


def kalshi_url(event_ticker: str) -> str:
    """The combo's page: kalshi.com/markets/<series>/<series>/<event>, lower case (slate.ts's form)."""
    event = event_ticker.lower()
    series = event.split("-", 1)[0]
    return f"https://kalshi.com/markets/{series}/{series}/{event}"


def _refusal(collection: Mapping[str, Any], legs: Sequence[ComboLeg]) -> str | None:
    """Why this collection cannot take these legs, or None if it can."""
    events = {e.get("ticker"): e for e in collection.get("associated_events") or ()}
    if any(l.event_ticker not in events for l in legs):
        return NO_COLLECTION
    if len(legs) < int(collection.get("size_min") or 0):
        return "too few legs for a Kalshi combo"
    cap = int(collection.get("size_max") or 0)
    if cap and len(legs) > cap:
        return "too many legs for one Kalshi combo"
    if collection.get("is_all_yes") and any(l.side != "yes" for l in legs):
        return "this Kalshi combo collection takes YES legs only"
    for l in legs:
        if l.side != "yes" and events[l.event_ticker].get("is_yes_only"):
            return f"{l.event_ticker}: YES only in a combo"
    per_event = Counter(l.event_ticker for l in legs)
    for event, n in per_event.items():
        limit = 1 if collection.get("is_single_market_per_event") else int(events[event].get("size_max") or 0)
        if limit and n > limit:
            return "too many legs for one Kalshi combo"
    return None


def _order(collection: Mapping[str, Any]) -> tuple[bool, str]:
    return (not str(collection.get("series_ticker") or "").startswith("KXMVESPORTS"),
            str(collection.get("collection_ticker") or ""))


def pick_collection(collections: Sequence[Mapping[str, Any]],
                    legs: Sequence[ComboLeg]) -> tuple[str | None, str | None]:
    """(collection ticker, None), or (None, the reason no collection takes the legs).

    The reason is the preferred collection's that holds every leg's event, so a
    ticket Kalshi lists but cannot combine says why, not just "none".
    """
    reason = NO_COLLECTION
    for collection in sorted(collections, key=_order):
        why = _refusal(collection, legs)
        if why is None:
            return str(collection["collection_ticker"]), None
        if reason == NO_COLLECTION:
            reason = why
    return None, reason
