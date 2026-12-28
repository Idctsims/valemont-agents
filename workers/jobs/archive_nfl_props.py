"""Weekly store-only archive of the Kalshi data F1 and F2 will need.

    python -m jobs.archive_nfl_props --week 13 --to-storage [--revision N]

docs/preregistration_nfl.md §8: F1 and F2 are evaluated once, in January,
on 2026 weeks 5–18, from 1-minute candles and trade prints. Kalshi does not
document how long it keeps them, so this job copies them to Supabase Storage
as the weeks happen (jobs/archive_props_storage.py,
docs/props_archive_storage.md). Weeks 1–5 were written to Postgres and exported
whole to the same bucket on 2026-12-28 (§11 there; db/109 dropped the tables).

**Store only.** It fetches, uploads and counts rows. It computes no feature,
no price at t, no R, and never reads the archive back. Printing a quantity F1
or F2 evaluates would be an interim look (§8.1), and the job does not do it.

What is stored, per yardage-prop market (`KXNFLPASSYDS`, `KXNFLRSHYDS`,
`KXNFLRECYDS`) of a regular-season game in the week: the market row (kickoff
from nflverse), its settlement once settled, 1-minute candles from
kickoff − 3 h to kickoff plus the single latest candle before that window, and
every trade print in [kickoff − 3 h, kickoff). That keeps "the latest candle at
or before x" exact for every x ≥ kickoff − 3 h, which covers the quote at
t = kickoff − 75 min (≤ 60 min old) and the close at kickoff, and keeps every
print in the maker window [t, kickoff).

Run weekly, by hand, after Monday night's game: the Tuesday after a week.
Kalshi jobs run one at a time.
"""

from __future__ import annotations

import argparse
import logging
import sys
from datetime import datetime, timedelta, timezone
from typing import Final, Sequence

from core.paths import load_env
from sports.nfl.schedule import Game, NflSchedule
from venues.kalshi.client import Candle, KalshiClient

log = logging.getLogger("valemont.archive_nfl_props")

SEASON: Final = 2026
SERIES: Final = ("KXNFLPASSYDS", "KXNFLRSHYDS", "KXNFLRECYDS")
LAST_WEEK: Final = 18
CANDLE_FETCH: Final = timedelta(hours=24)
KEEP_WINDOW: Final = timedelta(hours=3)
#: A game is archived only once this long after kickoff, so the window is complete.
SETTLE_GRACE: Final = timedelta(hours=5)


def keep_candles(candles: Sequence[Candle], kickoff: datetime) -> list[Candle]:
    """Candles ending in [kickoff − 3 h, kickoff], plus the latest one before
    that window. Nothing after kickoff (db/011 would refuse it anyway)."""
    start = kickoff - KEEP_WINDOW
    pre = [c for c in candles if c.end < start]
    window = [c for c in candles if start <= c.end <= kickoff]
    return ([max(pre, key=lambda c: c.end)] if pre else []) + sorted(window, key=lambda c: c.end)


def ready(game: Game, now: datetime) -> bool:
    return game.kickoff + SETTLE_GRACE <= now


def week_games(schedule: NflSchedule, week: int) -> list[Game]:
    if not 1 <= week <= LAST_WEEK:
        raise SystemExit(f"week {week} is outside 1–{LAST_WEEK}")
    return [g for g in schedule.games if g.season == SEASON and g.week == week and g.game_type == "REG"]


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--week", type=int, required=True)
    ap.add_argument("--to-storage", action="store_true", required=True,
                    help="write to Supabase Storage (docs/props_archive_storage.md), "
                         "the only destination since db/109")
    ap.add_argument("--revision", type=int, default=1,
                    help="2+ only after the previous revision "
                         "recorded unsettled markets")
    args = ap.parse_args(argv)
    week = args.week

    # Imported here: archive_props_storage imports this module.
    from core.s3 import S3Client, S3Config
    from jobs import archive_props_storage
    store = S3Client(S3Config.from_env())  # refuses, naming any missing .env key
    if not store.bucket_exists():  # before the half-hour fetch, not after it
        log.error("bucket %s does not exist; create it (private) in the dashboard", store.bucket)
        return archive_props_storage.EXIT_REFUSED
    log.info("bucket %s, week %d, revision %d", store.bucket, week, args.revision)
    return archive_props_storage.run(
        week, args.revision, schedule=NflSchedule.fetch([SEASON]),
        client=KalshiClient(min_interval=0.3), store=store, now=datetime.now(timezone.utc))


if __name__ == "__main__":
    load_env()  # the repo's one .env (core/paths.py); Railway injects variables instead
    sys.exit(main())
