"""M5's §7 analysis: per tier, which of the 9 rule sets the frozen rule picks. RUN ONCE.

Frozen texts: docs/preregistration_parlays.md §7 (stamped), docs/betting_science_audit.md
§6 M5 (frozen), and the owner's Dec 1 decisions in docs/research/m5_dec3_plan.md §1
(cost measure A, the 9 sets one at a time around P2.1, the tie rules including the
1-point tie, the 14 x 24 h days, strictly above 1c). This file is written to those
texts and committed before it reads any M5 row; it reads ONLY the exported files
(research_data/m5/, gitignored), checked against the committed manifest
(docs/research/m5_export_manifest.json) first, never the live tables.

    cd workers
    ..\\venv\\Scripts\\python.exe -m scripts.research.m5_analysis

It refuses if its output exists, if this file differs from the commit it runs at,
or if any input file differs from the manifest. The output JSON's sha256 is printed.

What it does, per snapshot (28), per set (9): production's own P2.1 search,
`consensus.parlay_ticket.slot` (every tier per sport, plus the cross-sport Lotto:
greedy, the depth-first rebuild, `3 per game`, the windows, the leg counts, rules
5-11, fair_p from the shipped copula and rho table), with that set's four values:

    set  ask band     spread  legs/game  one prop/player
    0    0.75-0.95    3c      3          on       (P2.1)
    1    0.70-0.95    3c      3          on
    2    0.80-0.95    3c      3          on
    3    0.75-0.90    3c      3          on
    4    0.75-0.95    2c      3          on
    5    0.75-0.95    4c      3          on
    6    0.75-0.95    3c      2          on
    7    0.75-0.95    3c      4          on
    8    0.75-0.95    3c      3          off      (rule 7's refusals still apply)

The band and spread are applied in this file's rules 1-4 (as parlay_legs.ask_band
and .spread, with the set's bounds, inclusive). Legs per game and rule 8 are module
values of consensus.parlay_ticket (MAX_PER_GAME, _player), set for one task and
restored after it; set 6 and 7's value also sets the `3 per game` count, as the
search reads the same constant.

Per tier (Safer, Mid, Lotto with its cross-sport ticket), per set:
- cost over fair per ticket (decision 1, A): (scored price + taker fee per contract)
  / fair p - 1; the fee is parlay_ticket.taker_fee_order (0.07 x P x (1 - P) x 100,
  rounded up to the cent) / 100;
- days qualifying (decision 3, A): day d is [first snapshot + 24 h x d, + 24 h),
  d = 0..13; each must hold exactly two snapshots or the run refuses. A day
  qualifies with >= 5 distinct tickets (a ticket = its set of (market, side)) over
  its two snapshots, every sport plus the cross-sport Lotto together;
- the share of tickets whose scored price (the product of side asks) is STRICTLY
  above 0.01;
- qualifies: >= 12 of 14 days AND that share >= 0.95;
- also reported: ticket count, distinct tickets, median fair p (hit probability),
  median payout multiple (1 / scored price), the binding rules of empty results
  (how often the tick floor binds among them), modeled-pair and measured-pair shares.

The rule (§7 frozen, ties by the owner's Dec 1 rules), per tier:
- no qualifying set: P2.1 stays (`no set qualifies`);
- set 0 qualifies: a set wins only if its median is MORE than 0.01 below set 0's
  (|median - set 0's| <= 0.01 ties with set 0, and set 0 stays). If any beat it so,
  the lowest median among them wins; ties: the larger measured-pair share, then the
  lowest set number. If none: set 0 stays (`set 0 lowest` when no qualifying set's
  median is below set 0's, else `1-point tie`);
- set 0 does not qualify: the lowest median among the qualifying sets; ties: the
  larger measured-pair share, then the lowest set number.

Readings where the texts are silent, stated so the owner can see them (each fixed
here before any M5 row is read):
R1  Rule 2 (fresh) cannot be simulated: a snapshot holds the board's last read,
    not a slot's re-quote. The snapshot's bid and ask stand in for the re-quote;
    no leg is dropped for its age. A leg with no ask for its side (or no
    two-sided quote) fails, as `fresh` and `candidates` require.
R2  Consensus p is the snapshot's (leg_consensus_for at the take, from the same
    board prices the snapshot holds), so it is the engine's p on those quotes.
R3  The median and the 1c share are over every ticket drawn: one per (snapshot,
    tier, scope) result with a ticket, as the agents would commit them. A ticket
    drawn in two snapshots counts twice there (once in the distinct-ticket count).
R4  The measured-pair share for the tie rule is pooled: measured pairs over all
    same-game pairs of the set's drawn tickets in that tier (1.0 with none).
R5  A prop's player is its tail before the last `-` (m5_step0.md: 1:1 with the
    board's subject on all player-events); a prop tail with no `-` has no player
    (counted and reported). The market ticker is event_ticker-tail ('' = the
    event's own ticker, db/075). Kind g/p/o = game_line/prop/other.
R6  League (the rho table's key) is kalshi_series_board's for the series where it
    has a row (exported beside the M5 tables), else the board's own prefix rule
    (sports.kalshi_board.league_of with no labels).
R7  The clock of a snapshot is its taken_at; a leg's start is taken_at +
    starts_in_min (only rule 1 reads it; every exported event is not started).

AMENDMENT A1 (owner-approved, 2026-12-03, before any result existed). The first
and only run of the frozen script (commit 4015728) REFUSED in days_of, after
verify_inputs and build_snapshots and before any ticket was built or any cost
computed; it wrote no output. Its message: "days are not 14 x 2 snapshots:
{0: 2, 1: 3, 2: 2, ..., 7: 1, ..., 9: 3, ..., 13: 1}". Why: days were exact 24 h
periods from the first snapshot's taken_at (22:30:00.260913 UTC Nov 19), and the
job stamps each snapshot a fraction of a second after :30:00 (e.g. Nov 21 pm
22:30:00.223161), so a snapshot a few milliseconds early fell into the day
before. The one change: days are counted from each taken_at rounded DOWN TO THE
MINUTE (`_minute`), so every snapshot sits at exactly hh:30:00 and each day is
one pm and the next am. Nothing else changes: the same 14 x 24 h days, the same
refusal if they are not 14 x 2, R7's clock is still the exact taken_at.
"""

from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
import math
import statistics
import subprocess
import sys
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

from consensus import correlation as cr
from consensus import parlay_legs as pl
from consensus import parlay_ticket as pt
from core.paths import REPO_ROOT
from sports.kalshi_board import league_of

INPUT_DIR = REPO_ROOT / "research_data" / "m5"
MANIFEST = REPO_ROOT / "docs" / "research" / "m5_export_manifest.json"
OUTPUT = INPUT_DIR / "m5_analysis_output.json"
SCRIPT = "workers/scripts/research/m5_analysis.py"

NULL = "\\N"
#: The four M5 tables and the series context, as the export writes them.
FILES: Mapping[str, str] = {
    "research_board_snapshots": "research_board_snapshots.csv.gz",
    "research_board_snapshot_events": "research_board_snapshot_events.csv.gz",
    "research_board_snapshot_legs": "research_board_snapshot_legs.csv.gz",
    "research_board_eligibility": "research_board_eligibility.csv.gz",
    "series_league": "series_league.csv.gz",
}

TIERS = ("safer", "mid", "lotto")
TICKETS_PER_DAY = 5
DAYS = 14
DAYS_NEEDED = 12
FLOOR = Decimal("0.01")
ABOVE_SHARE = 0.95
TIE_POINT = 0.01


@dataclass(frozen=True)
class RuleSet:
    n: int
    ask_lo: Decimal
    ask_hi: Decimal
    spread: Decimal
    per_game: int
    one_prop: bool
    change: str


SETS: tuple[RuleSet, ...] = (
    RuleSet(0, Decimal("0.75"), Decimal("0.95"), Decimal("0.03"), 3, True, "nothing (P2.1)"),
    RuleSet(1, Decimal("0.70"), Decimal("0.95"), Decimal("0.03"), 3, True, "band floor down"),
    RuleSet(2, Decimal("0.80"), Decimal("0.95"), Decimal("0.03"), 3, True, "band floor up"),
    RuleSet(3, Decimal("0.75"), Decimal("0.90"), Decimal("0.03"), 3, True, "band top down"),
    RuleSet(4, Decimal("0.75"), Decimal("0.95"), Decimal("0.02"), 3, True, "spread cap down"),
    RuleSet(5, Decimal("0.75"), Decimal("0.95"), Decimal("0.04"), 3, True, "spread cap up"),
    RuleSet(6, Decimal("0.75"), Decimal("0.95"), Decimal("0.03"), 2, True, "legs per game down"),
    RuleSet(7, Decimal("0.75"), Decimal("0.95"), Decimal("0.03"), 4, True, "legs per game up"),
    RuleSet(8, Decimal("0.75"), Decimal("0.95"), Decimal("0.03"), 3, False, "one prop per player off"),
)

KINDS = {"g": "game_line", "p": "prop", "o": "other"}
TIER_NAMES = {"k": "kalshi", "e": "espn", "b": "books"}


class Refused(SystemExit):
    pass


# --------------------------------------------------------------------------- inputs
def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_rows(path: Path) -> tuple[list[str], list[list[str]]]:
    """A gzipped CSV as the export writes it: header, then rows of raw text (NULL = \\N)."""
    with gzip.open(path, "rt", encoding="utf-8", newline="") as f:
        r = csv.reader(f)
        header = next(r)
        return header, [row for row in r]


def canonical_md5(rows: Iterable[Sequence[str]]) -> str:
    """md5 of the rows' canonical text: fields joined by \\x1f, rows by \\n, in file
    order. The export computes the same in the database (each column's ::text,
    NULL as \\N, ordered by the table's key)."""
    return hashlib.md5("\n".join("\x1f".join(r) for r in rows).encode("utf-8")).hexdigest()


def verify_inputs(base: Path, manifest_path: Path) -> dict[str, tuple[list[str], list[list[str]]]]:
    if not manifest_path.exists():
        raise Refused(f"refused: no manifest at {manifest_path}")
    man = json.loads(manifest_path.read_text(encoding="utf-8"))
    out = {}
    for name, fname in FILES.items():
        entry = man["files"].get(name)
        path = base / fname
        if entry is None or not path.exists():
            raise Refused(f"refused: {name} missing from the manifest or from {base}")
        if sha256_file(path) != entry["sha256"]:
            raise Refused(f"refused: {fname} sha256 differs from the manifest")
        header, rows = read_rows(path)
        if len(rows) != entry["rows"] or canonical_md5(rows) != entry["md5"]:
            raise Refused(f"refused: {fname} rows or md5 differ from the manifest")
        out[name] = (header, rows)
    return out


def _v(s: str) -> str | None:
    return None if s == NULL else s


def _ts(s: str) -> datetime:
    return datetime.fromisoformat(s.replace(" ", "T"))


def _b(s: str | None) -> bool | None:
    return None if s is None else s == "t"


# --------------------------------------------------------------------------- snapshots -> legs
@dataclass(frozen=True)
class Snap:
    id: int
    taken_at: datetime
    legs: tuple[pl.Leg, ...]


def build_snapshots(data: Mapping[str, tuple[list[str], list[list[str]]]]) -> tuple[list[Snap], dict[str, Any]]:
    def recs(name: str) -> list[dict[str, str | None]]:
        header, rows = data[name]
        return [{k: _v(v) for k, v in zip(header, row)} for row in rows]

    series_league: dict[str, str | None] = {r["series_ticker"]: r["league"] for r in recs("series_league")}
    snaps = sorted((r for r in recs("research_board_snapshots") if r["is_test"] == "f"),
                   key=lambda r: _ts(r["taken_at"]))
    events = {(r["snapshot_id"], r["idx"]): r for r in recs("research_board_snapshot_events")}
    by_snap: dict[str, list[dict[str, str | None]]] = defaultdict(list)
    for r in recs("research_board_snapshot_legs"):
        by_snap[r["snapshot_id"]].append(r)

    notes: Counter = Counter()
    out = []
    for s in snaps:
        now = _ts(s["taken_at"])
        legs: list[pl.Leg] = []
        for r in by_snap[s["id"]]:
            ev = events[(s["id"], r["event_idx"])]
            tail = r["tail"] or ""
            ticker = ev["event_ticker"] if tail == "" else f"{ev['event_ticker']}-{tail}"
            kind = KINDS[r["kind"]]
            subject = None
            if kind == "prop":
                if "-" in tail:
                    subject = tail.rsplit("-", 1)[0]
                else:
                    notes["prop_tail_without_player"] += 1
            series = ev["series_ticker"]
            if series in series_league:
                league = series_league[series]
            else:
                league = league_of(series, ())
                notes["league_by_prefix_rule"] += 1

            def d(x: str | None, scale: bool = True) -> Decimal | None:
                return None if x is None else (Decimal(x) / 10000 if scale else Decimal(x))

            m = pl.Market(
                market_ticker=ticker, event_ticker=ev["event_ticker"], game_ticker=ev["game_ticker"],
                series_ticker=series, sport=ev["sport"], league=league,
                starts_at=now + timedelta(minutes=int(ev["starts_in_min"])), market_kind=kind, stat=r["stat"],
                subject=subject, team=r["team"], line=d(r["line"], scale=False), tier=TIER_NAMES[r["tier"]],
                p_yes=d(r["p"]), yes_bid=d(r["yes_bid"]), yes_ask=d(r["yes_ask"]), payout="binary",
                combo_eligible=True, combo_yes_only=bool(_b(ev["combo_yes_only"])),
                combo_size_max=None if ev["combo_size_max"] is None else int(ev["combo_size_max"]),
                mutually_exclusive=_b(ev["mutually_exclusive"]))
            q = pl.Quote(m.yes_bid, m.yes_ask, now)
            legs.extend(pl.Leg(m, side, q) for side in pl.SIDES)
        out.append(Snap(int(s["id"]), now, tuple(legs)))
    return out, dict(notes)


def _minute(t: datetime) -> datetime:
    """Amendment A1: a snapshot's time for day-counting, rounded down to the minute."""
    return t.replace(second=0, microsecond=0)


def days_of(snaps: Sequence[Snap]) -> dict[int, int]:
    """{snapshot id: day 0..13}: 14 consecutive 24 h periods from the first snapshot,
    two snapshots each (decision 3, A). Anything else refuses."""
    if len(snaps) != 2 * DAYS:
        raise Refused(f"refused: {len(snaps)} real snapshots, not {2 * DAYS}")
    first = _minute(snaps[0].taken_at)  # amendment A1: whole minutes
    day = {s.id: int((_minute(s.taken_at) - first) // timedelta(hours=24)) for s in snaps}
    per = Counter(day.values())
    if sorted(per) != list(range(DAYS)) or set(per.values()) != {2}:
        raise Refused(f"refused: days are not 14 x 2 snapshots: {dict(sorted(per.items()))}")
    return day


# --------------------------------------------------------------------------- one task
def passes_1_4(leg: pl.Leg, rs: RuleSet, now: datetime) -> bool:
    """Rules 1-4 with the set's band and spread (R1: the snapshot's quote is the re-quote)."""
    if not pl.universe(leg, now):
        return False
    a, sp = leg.ask, leg.spread
    return a is not None and rs.ask_lo <= a <= rs.ask_hi and sp is not None and sp <= rs.spread


_TABLE: cr.RhoTable | None = None


def _init() -> None:
    global _TABLE
    _TABLE = cr.load_table()


def run_task(snap: Snap, rs: RuleSet) -> dict[str, Any]:
    """One snapshot under one set: production's slot, the set's values patched in and restored."""
    assert _TABLE is not None
    saved = (pt.MAX_PER_GAME, pt._player)
    pt.MAX_PER_GAME = rs.per_game
    if not rs.one_prop:
        pt._player = lambda c: None  # rule 8 off; combo.structure's refusals (rule 7) are untouched
    try:
        passed = [leg for leg in snap.legs if passes_1_4(leg, rs, snap.taken_at)]
        s = pt.slot(passed, _TABLE)
    finally:
        pt.MAX_PER_GAME, pt._player = saved
    results = []
    for r in s.results:
        row: dict[str, Any] = {"tier": r.tier, "scope": r.scope, "sport": r.sport, "candidates": r.candidates}
        if r.ticket is None:
            row["binding"] = r.binding
        else:
            p = r.ticket.priced
            fee = p.taker_fee_order / pt.NOMINAL_CONTRACTS
            row.update({
                "key": sorted(f"{c.m.market_ticker}:{c.leg.side}" for c in r.ticket.legs),
                "legs": len(r.ticket.legs), "scored": str(p.scored_price), "fee": str(fee),
                "fair_p": p.fair_p, "cost": (float(p.scored_price + fee) / p.fair_p - 1.0) if p.fair_p > 0 else math.inf,
                "pairs": p.pairs, "measured": p.measured_pairs, "prior": p.prior_pairs, "search": r.ticket.search,
            })
        results.append(row)
    return {"snapshot": snap.id, "set": rs.n, "passed": len(passed), "no_p": s.no_p, "results": results,
            "rho_sha256": _TABLE.sha256, "rho_version": _TABLE.data.get("version")}


# --------------------------------------------------------------------------- aggregate and decide
def aggregate(tasks: Sequence[Mapping[str, Any]], day: Mapping[int, int]) -> dict[str, dict[int, dict[str, Any]]]:
    out: dict[str, dict[int, dict[str, Any]]] = {}
    for tier in TIERS:
        out[tier] = {}
        for rs in SETS:
            tickets, empty = [], Counter()
            for t in tasks:
                if t["set"] != rs.n:
                    continue
                for r in t["results"]:
                    if r["tier"] != tier:
                        continue
                    if "key" in r:
                        tickets.append((day[t["snapshot"]], r))
                    else:
                        empty[r["binding"]] += 1
            per_day: dict[int, set] = defaultdict(set)
            for d, r in tickets:
                per_day[d].add(tuple(r["key"]))
            days_ok = sum(1 for d in range(DAYS) if len(per_day[d]) >= TICKETS_PER_DAY)
            n = len(tickets)
            above = sum(1 for _, r in tickets if Decimal(r["scored"]) > FLOOR)
            pairs = sum(r["pairs"] for _, r in tickets)
            measured = sum(r["measured"] for _, r in tickets)
            modeled = sum(r["measured"] + r["prior"] for _, r in tickets)
            share = above / n if n else 0.0
            out[tier][rs.n] = {
                "set": rs.n, "change": rs.change, "tickets": n,
                "distinct_tickets": len({tuple(r["key"]) for _, r in tickets}),
                "median_cost": statistics.median(r["cost"] for _, r in tickets) if n else None,
                "days_qualifying": days_ok, "tickets_by_day": [len(per_day[d]) for d in range(DAYS)],
                "share_above_1c": share,
                "qualifies": days_ok >= DAYS_NEEDED and n > 0 and share >= ABOVE_SHARE,
                "median_fair_p": statistics.median(r["fair_p"] for _, r in tickets) if n else None,
                "median_payout_multiple": statistics.median(1 / float(r["scored"]) for _, r in tickets) if n else None,
                "pairs": pairs, "measured_share": measured / pairs if pairs else 1.0,
                "modeled_share": modeled / pairs if pairs else 1.0,
                "empty_results": sum(empty.values()), "binding": dict(empty.most_common()),
                "tick_floor_binds": empty.get(pt.RULE_LABELS[11], 0),
                "searches": dict(Counter(r["search"] for _, r in tickets)),
            }
    return out


def decide(rows: Mapping[int, Mapping[str, Any]]) -> dict[str, Any]:
    """One tier's winner by §7 and the owner's Dec 1 tie rules."""
    q = [rows[s.n] for s in SETS if rows[s.n]["qualifies"]]
    s0 = rows[0]
    base = {"set0_median": s0["median_cost"], "set0_qualifies": s0["qualifies"],
            "qualifying": [r["set"] for r in q]}

    def best(cands: Sequence[Mapping[str, Any]]) -> Mapping[str, Any]:
        return min(cands, key=lambda r: (r["median_cost"], -r["measured_share"], r["set"]))

    def done(w: Mapping[str, Any], rule: str) -> dict[str, Any]:
        diff = None if w["median_cost"] is None or s0["median_cost"] is None else w["median_cost"] - s0["median_cost"]
        return {**base, "winner": w["set"], "winner_median": w["median_cost"], "difference": diff,
                "p21_stays": w["set"] == 0, "decided_by": rule}

    if not q:
        return done(s0, "no set qualifies: P2.1 stays")
    if s0["qualifies"]:
        beat = [r for r in q if r["set"] != 0 and r["median_cost"] < s0["median_cost"] - TIE_POINT]
        if beat:
            w = best(beat)
            ties = [r for r in beat if r["median_cost"] == w["median_cost"]]
            return done(w, "lowest median, more than 1 point below set 0"
                        + ("; tie broken by measured share, then set number" if len(ties) > 1 else ""))
        lower = [r for r in q if r["set"] != 0 and r["median_cost"] < s0["median_cost"]]
        return done(s0, "1-point tie: set 0 stays" if lower else "set 0 lowest")
    w = best(q)
    ties = [r for r in q if r["median_cost"] == w["median_cost"]]
    return done(w, "set 0 does not qualify: lowest median among qualifying sets"
                + ("; tie broken by measured share, then set number" if len(ties) > 1 else ""))


# --------------------------------------------------------------------------- main
def git_state() -> str:
    here = Path(__file__).resolve()
    h = subprocess.run(["git", "rev-parse", "HEAD"], cwd=here.parent, capture_output=True, text=True).stdout.strip()
    dirty = subprocess.run(["git", "status", "--porcelain", "--", str(here)], cwd=here.parent,
                           capture_output=True, text=True).stdout.strip()
    if not h or dirty:
        raise Refused(f"refused: {SCRIPT} is not committed as it stands")
    return h


def run(base: Path, manifest: Path, output: Path, *, workers: int | None = None,
        commit: str | None = None) -> dict[str, Any]:
    if output.exists():
        raise Refused(f"refused: {output} exists; M5's analysis runs once")
    data = verify_inputs(base, manifest)
    snaps, notes = build_snapshots(data)
    day = days_of(snaps)
    jobs = [(s, rs) for s in snaps for rs in SETS]
    if workers == 0:  # in-process (tests); the same function, the same order
        _init()
        tasks = [run_task(s, rs) for s, rs in jobs]
    else:
        with ProcessPoolExecutor(max_workers=workers, initializer=_init) as ex:
            tasks = list(ex.map(run_task, [j[0] for j in jobs], [j[1] for j in jobs], chunksize=1))
    rho = {(t["rho_sha256"], t["rho_version"]) for t in tasks}
    if len(rho) != 1:
        raise Refused(f"refused: more than one rho table across tasks: {rho}")
    ((rho_sha, rho_version),) = rho
    agg = aggregate(tasks, day)
    result = {
        "study": "M5", "script": SCRIPT, "git": commit or git_state(),
        "manifest_sha256": sha256_file(manifest), "rho_sha256": rho_sha, "rho_version": rho_version,
        "snapshots": [{"id": s.id, "taken_at": s.taken_at.isoformat(), "day": day[s.id], "legs": len(s.legs) // 2}
                      for s in snaps],
        "notes": notes,
        "sets": [{"set": s.n, "ask_band": [str(s.ask_lo), str(s.ask_hi)], "spread": str(s.spread),
                  "per_game": s.per_game, "one_prop": s.one_prop, "change": s.change} for s in SETS],
        "tiers": {tier: {"sets": [agg[tier][s.n] for s in SETS], "decision": decide(agg[tier])} for tier in TIERS},
        "tasks": [{k: v for k, v in t.items() if k not in ("rho_sha256", "rho_version")} for t in tasks],
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(result, indent=1, sort_keys=True, default=str).encode("utf-8")
    with output.open("xb") as f:  # exclusive: a second run cannot overwrite
        f.write(body)
    return result


def main(argv: list[str] | None = None) -> int:
    commit = git_state()
    result = run(INPUT_DIR, MANIFEST, OUTPUT, commit=commit)
    print(f"output {OUTPUT} sha256 {sha256_file(OUTPUT)} (git {commit}, rho {result['rho_sha256'][:12]})")
    for tier in TIERS:
        print(tier, json.dumps(result["tiers"][tier]["decision"], default=str))
    return 0


if __name__ == "__main__":
    # Run from the imported module, so the process pool's children (spawned on
    # Windows) resolve run_task, Snap and RuleSet by the same module name.
    from scripts.research.m5_analysis import main as _main
    sys.exit(_main())
