"""M5's analysis script (scripts/research/m5_analysis.py): the input check, the
day rule, the run-once guard and the decision rule, on synthetic files only. No
M5 row is read here."""

from __future__ import annotations

import csv
import gzip
import io
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from scripts.research import m5_analysis as m5

T0 = datetime(2026, 11, 19, 22, 30, tzinfo=timezone.utc)


def _write(path: Path, header: list[str], rows: list[list[str]]) -> None:
    buf = io.StringIO(newline="")
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(header)
    w.writerows(rows)
    with gzip.open(path, "wt", encoding="utf-8", newline="") as f:
        f.write(buf.getvalue())


def fixture(base: Path, games: int = 12, bid: str = "7900") -> Path:
    """28 snapshots (pm then am, 12 h apart), each with `games` one-market events
    (kind other, so no same-game pair), YES ask 0.80, bid 0.79, p 0.80."""
    snaps, events, legs = [], [], []
    for i in range(28):
        sid = str(i + 1)
        at = T0 + timedelta(hours=12 * i) + timedelta(seconds=i)
        snaps.append([sid, "pm" if i % 2 == 0 else "am", at.date().isoformat(), at.isoformat(sep=" "),
                      at.isoformat(sep=" "), str(games), str(games), "100", "10", "f"])
        for g in range(1, games + 1):
            ev = f"KXTEST-26DEC{g:02d}G{g:02d}"
            events.append([sid, str(g), ev, ev, "KXTEST", "Other", "600", "\\N", "f", "\\N", "60"])
            legs.append([sid, str(g), "", "o", "\\N", "\\N", "\\N", bid, "8000", "100", "100", "8000", "k"])
    files = {
        "research_board_snapshots": (["id", "slot", "slot_date", "taken_at", "board_at", "events", "legs", "bytes",
                                      "ms", "is_test"], snaps),
        "research_board_snapshot_events": (["snapshot_id", "idx", "event_ticker", "game_ticker", "series_ticker",
                                            "sport", "starts_in_min", "combo_size_max", "combo_yes_only",
                                            "mutually_exclusive", "kalshi_age_s"], events),
        "research_board_snapshot_legs": (["snapshot_id", "event_idx", "tail", "kind", "stat", "team", "line",
                                          "yes_bid", "yes_ask", "fee_yes", "fee_no", "p", "tier"], legs),
        "research_board_eligibility": (["snapshot_id", "sport", "hours_band", "events", "eligible_events", "markets",
                                        "eligible_markets"], [["1", "Other", "0", "1", "1", "1", "1"]]),
        "series_league": (["series_ticker", "league"], [["KXTEST", "\\N"]]),
    }
    man = {"files": {}}
    for name, (header, rows) in files.items():
        path = base / m5.FILES[name]
        _write(path, header, rows)
        man["files"][name] = {"rows": len(rows), "md5": m5.canonical_md5(rows), "sha256": m5.sha256_file(path)}
    mp = base / "manifest.json"
    mp.write_text(json.dumps(man), encoding="utf-8")
    return mp


class Inputs(unittest.TestCase):
    def test_a_changed_file_refuses(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            mp = fixture(base)
            m5.verify_inputs(base, mp)
            man = json.loads(mp.read_text(encoding="utf-8"))
            man["files"]["research_board_snapshot_legs"]["md5"] = "0" * 32
            mp.write_text(json.dumps(man), encoding="utf-8")
            with self.assertRaises(m5.Refused):
                m5.verify_inputs(base, mp)

    def test_null_and_empty_string_stay_distinct(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            fixture(base)
            _, rows = m5.read_rows(base / m5.FILES["research_board_snapshot_legs"])
            self.assertEqual(rows[0][2], "")      # tail '' (the event's own ticker)
            self.assertEqual(rows[0][4], "\\N")   # stat NULL


class Days(unittest.TestCase):
    def test_fourteen_days_of_two(self) -> None:
        snaps = [m5.Snap(i, T0 + timedelta(hours=12 * i), ()) for i in range(28)]
        day = m5.days_of(snaps)
        self.assertEqual(day[0], 0)
        self.assertEqual(day[1], 0)
        self.assertEqual(day[27], 13)

    def test_sub_second_jitter_keeps_each_snapshot_in_its_day(self) -> None:
        # Amendment A1 (Dec 3): the real stamps (pm 22:30, am 16:30 UTC, each a
        # fraction of a second past :30:00, the first the LATEST of them) made
        # the frozen script count 3 snapshots in some days and 1 in others.
        from datetime import datetime, timezone
        first = datetime(2026, 11, 19, 22, 30, 0, 260913, tzinfo=timezone.utc)
        snaps = []
        for i in range(28):
            base = first.replace(microsecond=0) + timedelta(days=i // 2) + timedelta(hours=18 * (i % 2))
            snaps.append(m5.Snap(i, base + timedelta(microseconds=260913 if i == 0 else 223161), ()))
        day = m5.days_of(snaps)
        self.assertEqual([day[i] for i in range(28)], [i // 2 for i in range(28)])

    def test_a_missing_snapshot_refuses(self) -> None:
        snaps = [m5.Snap(i, T0 + timedelta(hours=12 * i), ()) for i in range(27)]
        with self.assertRaises(m5.Refused):
            m5.days_of(snaps)


def row(n: int, median: float | None, ok: bool, measured: float = 1.0) -> dict:
    return {"set": n, "median_cost": median, "qualifies": ok, "measured_share": measured}


class Decide(unittest.TestCase):
    def rows(self, *rs: dict) -> dict:
        out = {n: row(n, None, False) for n in range(9)}
        out.update({r["set"]: r for r in rs})
        return out

    def test_within_one_point_set_0_stays(self) -> None:
        d = m5.decide(self.rows(row(0, 0.20, True), row(3, 0.19, True)))
        self.assertEqual((d["winner"], d["decided_by"]), (0, "1-point tie: set 0 stays"))

    def test_exactly_one_point_is_a_tie(self) -> None:
        d = m5.decide(self.rows(row(0, 0.25, True), row(3, 0.24, True)))
        self.assertEqual(d["winner"], 0)

    def test_more_than_one_point_wins(self) -> None:
        d = m5.decide(self.rows(row(0, 0.20, True), row(3, 0.185, True), row(5, 0.17, True)))
        self.assertEqual(d["winner"], 5)
        self.assertAlmostEqual(d["difference"], -0.03)

    def test_set_0_lowest(self) -> None:
        d = m5.decide(self.rows(row(0, 0.10, True), row(1, 0.30, True)))
        self.assertEqual((d["winner"], d["decided_by"]), (0, "set 0 lowest"))

    def test_none_qualifies_p21_stays(self) -> None:
        d = m5.decide(self.rows(row(0, 0.10, False), row(1, 0.01, False)))
        self.assertTrue(d["p21_stays"])
        self.assertIn("no set qualifies", d["decided_by"])

    def test_set_0_not_qualifying_ties_by_measured_then_number(self) -> None:
        d = m5.decide(self.rows(row(0, 0.05, False), row(4, 0.20, True, 0.5), row(2, 0.20, True, 0.5),
                                row(7, 0.20, True, 0.4)))
        self.assertEqual(d["winner"], 2)
        d = m5.decide(self.rows(row(0, 0.05, False), row(4, 0.20, True, 0.6), row(2, 0.20, True, 0.5)))
        self.assertEqual(d["winner"], 4)

    def test_beaters_tie_by_measured_then_number(self) -> None:
        d = m5.decide(self.rows(row(0, 0.30, True), row(6, 0.10, True, 0.9), row(1, 0.10, True, 0.9)))
        self.assertEqual(d["winner"], 1)


class EndToEnd(unittest.TestCase):
    def test_runs_once_on_synthetic_files(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            mp = fixture(base)
            out = base / "out.json"
            res = m5.run(base, mp, out, workers=0, commit="test")
            safer = res["tiers"]["safer"]
            s0 = safer["sets"][0]
            # The same tickers every snapshot: 1 distinct ticket a day, so no day qualifies.
            self.assertEqual(s0["tickets_by_day"], [1] * 14)
            self.assertEqual(s0["days_qualifying"], 0)
            self.assertFalse(s0["qualifies"])
            self.assertTrue(out.exists())
            with self.assertRaises(m5.Refused):
                m5.run(base, mp, out, workers=0, commit="test")

    def test_each_set_s_band_and_spread_are_inclusive_bounds(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            # ask 0.80, bid 0.775: spread 2.5c
            res = m5.run(base, fixture(base, bid="7750"), base / "o.json", workers=0, commit="test")
            sets = res["tiers"]["safer"]["sets"]
            self.assertEqual(sets[0]["tickets"], 28)       # one Safer ticket a snapshot
            self.assertEqual(sets[2]["tickets"], 28)       # floor 0.80 is inclusive
            self.assertEqual(sets[4]["tickets"], 0)        # 2.5c > the 2c cap
            self.assertEqual(sets[5]["tickets"], 28)       # <= 4c
            self.assertEqual(sets[0]["share_above_1c"], 1.0)
            self.assertAlmostEqual(sets[0]["median_cost"], (0.32768 + 0.0155) / 0.32768 - 1, places=9)  # fee: 0.07 x P x (1-P) x 100 = 1.542 -> $1.55 / 100


if __name__ == "__main__":
    unittest.main()
