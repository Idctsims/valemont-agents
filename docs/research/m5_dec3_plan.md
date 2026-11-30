# M5 on Dec 3: the last snapshot, the export and drop, the §7 analysis, the P3 draft

Written 2026-11-30, for the owner's OK. **A plan only: nothing here has run,
and nothing runs against M5 data before the last snapshot (Dec 3, 10:30
Chicago).** Sources: `docs/preregistration_parlays.md` §7 (stamped),
`docs/betting_science_audit.md` §6 M5 (frozen) and §10 (the Nov 26 early
use), `docs/research/m5_step0.md`, db/084.

## 0. Where it stands (read via db_inspect, Nov 30 ~19:30 UTC)

- 22 of 28 real snapshots, none missed (Nov 19 pm to Nov 30 am). Left: Nov 30
  pm, Dec 1 am and pm, Dec 2 am and pm, **Dec 3 am (10:30 Chicago, 16:30
  UTC), the 28th.** The job refuses a 29th by itself.
- The four `research_board_*` tables: 35.2 MiB. Database 353.3 MiB (past the
  350 MiB trigger; owner, Nov 30: hold until the M5 drop, then report).
- At Nov 20-29's sizes (0.61-2.66 MB a snapshot) the last six add ~8 MiB, so
  ~43 MiB at the end.

## 1. Decisions needed before Dec 3 10:30 (nothing is computed until they are made)

The frozen text leaves two things open. Both must be fixed in writing, and
the analysis script committed, **before** the 28th snapshot is taken, so no
choice is made with the full data in view.

1. **The cost measure.** §6 M5 says "cost = `expected_quote` + fee − fair p",
   and §7 says "the lowest median cost over fair". `expected_quote` does not
   exist: M1 and M1b were both inconclusive and the owner closed M1 with no
   third attempt (`m1b_result_2026-11-20.md`), so it stays absent and never
   scored. Options:
   - **(a) recommended:** cost = scored price (product of the legs' asks) +
     the taker fee per contract, over fair p, minus 1. That is P2's own
     selection measure (`rel_cost_over_fair`) with the fee added, and it uses
     only what a snapshot holds. Under §0 this is the stricter reading
     (it is the price actually paid).
   - (b) the same without the fee (exactly P2's measure).
   - (c) declare M5 unevaluable as frozen, so P2.1 stays (§7: "if it is not
     accepted, P2 stays").
2. **The candidate rule sets.** §6 M5 names the dimensions, not the grid:
   ask band, spread cap, one prop per player, maximum legs per game, modeled
   pairs only, eligible only, one leg per capped event. The grid must be
   written down in full before any run, from that list only. **The Nov 26
   draft P3 (§10 of the audit) is not an input:** its rules, outputs and
   summaries are not consulted. A proposed grid, for the owner to edit:

   | Dimension | Values |
   |---|---|
   | Ask band | 0.75-0.95 (P2.1), 0.70-0.95, 0.80-0.95 |
   | Spread cap | 3¢ (P2.1), 2¢, 5¢ |
   | Legs per game | 3 (P2.1), 2 |
   | One prop per player | yes (P2.1), always on |
   | Modeled pairs only | yes (P2.1), always on |
   | Eligible only, one leg per capped event | always on (Kalshi's own limits) |

   That is 18 sets per tier, P2.1's own among them, so "no change" can win.
   The tiers' leg counts and price windows (§1, §3) are not in the grid:
   §7 replaces §3's leg rules only.
3. **What a "day" is for "at least 5 distinct tickets on 12 of the 14
   days".** Proposed: a Chicago date with at least one snapshot; the window
   holds 15 such dates (Nov 19 pm to Dec 3 am), so the rule reads "on at
   least 12 of the 15 dates", the stricter reading (§0). A ticket is distinct
   by its leg set (the slate rule's identity, CLAUDE.md §3).

## 2. Dec 3, in order

1. **10:30 Chicago:** the 28th snapshot. Read its row (`taken_at`, legs,
   bytes); the job's note must say it refuses further takes.
2. **The export** (read-only, `valemont_readonly`, from the owner's machine):
   - all four tables to `research_data/m5/` (gitignored), one gzipped CSV
     each, ordered by primary key;
   - a manifest committed to the repo: per table the row count, the sha256
     of the file, and the md5 of the same rows computed **in the database**
     (`md5(string_agg(row::text, E'\n' ORDER BY key))`);
   - egress ~40-45 MB, once.
3. **The analysis, run once** (§3 below), on the exported files only: never
   against the live tables. Its output JSON's sha256 goes in the report.
4. **The drop: db/096 (or the next free number), its own migration, pasted
   by the owner after the export is verified.**
   - The file carries the manifest's counts and md5s, recomputes them inside
     the migration and **refuses to drop if any differs** (the props-archive
     rule: every object hash-checked against the source rows before any
     drop).
   - It drops the four tables (their triggers go with them) and the three
     functions (`research_board_snapshot_take`, `_prune`, `_guard`). No guard
     is disabled first: `DROP TABLE` is not refused by them, and the
     self-test proves the drop happens only after the checks pass
     (rolled back).
   - A worker PR removes the `board_snapshot` job in the same release (it
     already refuses after 28; removing it stops a daily refusal).
5. **Report:** the database size after the drop (expected ~320-325 MiB,
   under 350), then the 350 MiB trigger reading the owner asked for.

## 3. The §7 analysis (frozen before Dec 3 10:30)

- A script, `workers/scripts/research/m5_analysis.py`, committed with its
  grid, cost measure and day rule (section 1) before the 28th snapshot. It
  reads only the exported files.
- For each tier and each rule set, on each of the 28 snapshots: P2.1's search
  (§3: greedy, the depth-first rebuild, `3 per game`) with that set's leg
  rules, the tier's leg counts and window unchanged; `fair_p` from the
  snapshot's consensus p and the frozen rho table (the version the agents
  use, its sha256 recorded).
- Per tier and set: the median cost over fair, the dates with at least 5
  distinct tickets, the share of tickets at or above 1¢ (leg-implied price),
  hit probability (fair p) and payout multiple, measured-pair share.
- **The rule (§7, frozen):** per tier, the set with the lowest median cost
  among those that draw at least 5 distinct tickets on 12 of the dates and
  stay at or above 1¢ on 95% of tickets; ties to the larger modeled-pair
  share. If no set qualifies for a tier, that tier keeps P2.1.
- **Run once.** The output is written once with its sha256; a rerun refuses
  if the output exists.

## 4. The P3 draft (after the owner accepts the M5 report)

- `docs/preregistration_parlays.md` **version 3**, rule version `P3`:
  - §0: the version-3 entry (why, the M5 output's sha256, cohort 3; P2 is
    cohort 1, P2.1 cohort 2, never pooled);
  - §3: replaced by each tier's chosen set (a tier with no qualifying set
    keeps P2.1's §3 text);
  - §4: `rule_version` `P3`;
  - every other section unchanged.
- Stamped by its own migration before its first slot (the db/086 and db/090
  pattern: scratch self-test, mutations, tuple check). The code refuses P3
  unless stamped (`require_stamped`).
- **"Never empty" is not a rule** (owner, Nov 30): empty slots stay
  recorded with their binding rule (§2).

## 5. Not in this plan

- Any read of M5's tables before the export.
- Any use of the Nov 26 draft P3 or its outputs.
- Outcomes: M5's tables hold prices only; the analysis reads no settlement.
