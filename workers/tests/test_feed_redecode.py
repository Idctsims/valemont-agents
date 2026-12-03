"""Late Google News decodes (db/103; owner, 2026-12-03): the ingest sweep
after the sources. Google's decoder failed for the worker on Nov 16-20 and
213 items stayed url NULL, so 207 stories had no lead and never showed."""

from __future__ import annotations

import unittest
from unittest import mock

from core import ledger
from feed import ingest


class Redecode(unittest.TestCase):
    def setUp(self) -> None:
        self.due = [(1, "https://news.google.com/rss/articles/a"), (2, "https://news.google.com/rss/articles/b"),
                    (3, "https://news.google.com/rss/articles/c")]
        self.asked: tuple | None = None
        self.failed: list[int] = []
        self.stored: list[tuple[int, str]] = []

        def due(limit, max_attempts, days, min_age_min, **kw):
            self.asked = (limit, max_attempts, days, min_age_min)
            return self.due

        def redecoded(item_id, url, **kw):
            self.stored.append((item_id, url))
            return "lead" if item_id == 1 else "duplicate"

        for name, fn in (("feed_redecode_due", due),
                         ("feed_redecode_failed", lambda item_id, **kw: self.failed.append(item_id)),
                         ("feed_redecoded", redecoded)):
            p = mock.patch.object(ledger, name, fn)
            p.start()
            self.addCleanup(p.stop)
        decoded = {"https://news.google.com/rss/articles/a": "https://WWW.Complex.com/x?utm_source=g",
                   "https://news.google.com/rss/articles/b": None,
                   "https://news.google.com/rss/articles/c": "https://www.nfl.com/y"}
        self.run = ingest.Ingest(get=lambda *a, **k: None, decode=decoded.get,  # type: ignore[arg-type]
                                 throttle=ingest.Throttle(1000.0, sleep=lambda s: None))

    def test_each_outcome_is_stored_and_counted(self) -> None:
        out = self.run.redecode()
        self.assertEqual(self.asked, (ingest.REDECODE_PER_RUN, ingest.REDECODE_MAX_ATTEMPTS,
                                      ingest.REDECODE_DAYS, ingest.REDECODE_MIN_AGE_MIN))
        # The decoded url is canonicalized like an ingest decode.
        self.assertEqual(self.stored, [(1, "https://www.complex.com/x"), (3, "https://www.nfl.com/y")])
        self.assertEqual(self.failed, [2])
        self.assertEqual(out, {"lead": 1, "failed": 1, "duplicate": 1})

    def test_nothing_due_asks_nothing(self) -> None:
        self.due = []
        self.assertEqual(self.run.redecode(), {})
        self.assertEqual((self.stored, self.failed), ([], []))

    def test_the_run_line_names_them(self) -> None:
        stats = ingest.RunStats(redecode={"lead": 2, "failed": 1})
        self.assertIn("late decodes: failed 1, lead 2", stats.line())
        self.assertNotIn("late decodes", ingest.RunStats().line())


if __name__ == "__main__":
    unittest.main()
