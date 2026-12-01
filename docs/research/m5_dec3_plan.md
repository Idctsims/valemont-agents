# M5 on Dec 3: the last snapshot, the export and drop, the §7 analysis, the P3 draft

Written 2026-11-30, for the owner's OK. **A plan only: nothing here has run,
and nothing runs against M5 data before the last snapshot (Dec 3, 10:30
Chicago).** Sources: `docs/preregistration_parlays.md` §7 (stamped),
`docs/betting_science_audit.md` §6 M5 (frozen) and §10 (the Nov 26 early
use), `docs/research/m5_step0.md`, db/084.

**The three §1 decisions were made by the owner on 2026-12-01, before any M5
analysis and before the 28th snapshot.** Each is recorded under its
decision below as "Decided".

## 0. Where it stands (read via db_inspect, Nov 30 ~19:30 UTC)

- 22 of 28 real snapshots, none missed (Nov 19 pm to Nov 30 am). Left: Nov 30
  pm, Dec 1 am and pm, Dec 2 am and pm, **Dec 3 am (10:30 Chicago, 16:30
  UTC), the 28th.** The job refuses a 29th by itself.
- The four `research_board_*` tables: 35.2 MiB. Database 353.3 MiB (past the
  350 MiB trigger; owner, Nov 30: hold until the M5 drop, then report).
- At Nov 20-29's sizes (0.61-2.66 MB a snapshot) the last six add ~8 MiB, so
  ~43 MiB at the end.

## 1. Three decisions, made by the owner on Dec 1 (nothing is computed until the 28th snapshot)

**Where these come from.** Every option and recommendation below is derived
only from the frozen texts quoted with it and from the design (the stamped
pre-registration, CLAUDE.md, db/084). None comes from the Nov 26 dry run
(audit §10): its rules, outputs and summaries were not read for this. The
author of this section did see, while tracing that session on Nov 30, the
per-snapshot leg counts it printed (all, banded, books-tier, espn-tier legs
for snapshots 12-48); nothing below uses them. The decisions, the analysis
script and its grid are committed **before** the 28th snapshot, so no choice
is made with the full data in view.

**The frozen texts:**

> `docs/preregistration_parlays.md` §7 (stamped): "M5 (audit §6, frozen)
> snapshots the board for 14 days from the day db/084 deploys. Its rule
> picks, per tier, the rule set with the lowest median cost over fair among
> those that draw at least 5 distinct tickets on 12 of the 14 days and stay
> at or above 1¢ on 95% of tickets."

> `docs/betting_science_audit.md` §6 M5 (frozen): "Method: simulate each tier
> under candidate rules: ask band, spread cap, one prop per player, maximum
> legs per game, modeled pairs only, eligible only, one leg per capped event.
> Output per rule set: cost = `expected_quote` + fee − fair p, hit
> probability, payout multiple, how often the tick binds. Decision rule: per
> tier, the rule set with the lowest median cost over fair, among those that
> can draw at least 5 distinct tickets on 12 of the 14 days and whose
> leg-implied price is above 1¢ on 95% of tickets. Ties go to the set with
> the larger share of modeled pairs."

One discrepancy between them, settled by §0 ("a rule that turns out
ambiguous takes its stricter reading, and the reading is recorded"): §7 says
"at or above 1¢", the audit "above 1¢". **Stricter: strictly above 1¢.**

### Decision 1: the cost measure, without `expected_quote`

What is frozen: "cost = `expected_quote` + fee − fair p" (audit), ranked as
"the lowest median cost over fair" (both). `expected_quote` is "the product
of mids plus M1's measured premium ... once M1 is frozen; until then absent,
shown as 'pending (M1)'" and "Never scored" (§4). M1 and M1b were both
inconclusive, with no third attempt, so it does not exist and cannot.

| Option | Cost per ticket | For | Against |
|---|---|---|---|
| **A** | (scored price + taker fee per contract) / fair p − 1 | Uses the price the agents actually commit at (§4: `scored_price` is the entry, the fee is inside the risk, §5). "Over fair" read as a ratio, as P2's own `rel_cost_over_fair` | Replaces `expected_quote` with the ask product, which the frozen text did not name |
| B | scored price / fair p − 1 | Exactly the measure P2 already selects on | Drops the fee the frozen text includes |
| C | scored price + fee − fair p (a difference) | Keeps the frozen formula's shape | Differences favour cheap tickets (a Lotto's cost is a few tenths of a cent); "over fair" reads as a ratio |
| D | product of mids + fee, against fair p | Closest to `expected_quote`'s definition (M1's premium taken as 0) | Assumes a fill at the mid, which M1 could not confirm, and the stamped §4 says an unmeasured `expected_quote` is never scored |
| E | Unevaluable as frozen: no switch, P2.1 stays | The most literal | Spends the 14 days for nothing |

**Decided (owner, Dec 1): A.** Cost over fair per ticket = (scored price +
taker fee per contract) ÷ fair p − 1. The fee is exactly the one §4 and §5
define: 0.07 × P × (1 − P) per contract on the scored price P, the order's
fee rounded up to the cent at the nominal 100 contracts, divided back to a
per-contract figure.

Why: A is the frozen expression with one substitution. The audit defines the
cost as a difference (`expected_quote` + fee − fair p) and ranks it "over
fair", that is, divided by fair p, which gives (`expected_quote` + fee) ÷ fair
p − 1. `expected_quote` cannot exist (M1 and M1b inconclusive, no third
attempt), so the scored price takes its place. That is the price the ledger
scores (§4, §5), and it never credits a fill better than the ask. The fee is
kept, as the frozen text names it.

### Decision 2: the candidate grid

What is frozen: seven dimensions (ask band, spread cap, one prop per player,
maximum legs per game, modeled pairs only, eligible only, one leg per capped
event), with no values, and "per tier, the rule set with the lowest median
cost". Not frozen: how many sets, and which values.

Three of the seven cannot sensibly vary:
- **Eligible only** and **one leg per capped event** are Kalshi's own combo
  limits (rule 1, rule 6): a ticket that breaks them cannot be built.
- **Modeled pairs only** (rule 9): without it a pair is priced at an assumed
  0, and `fair_p`, the measure's denominator, is no longer defined by the
  rho table.

They stay on in every set. So do each tier's leg counts and price window
(§1, §3): they came with version 2, after the audit froze, and are not among
its seven dimensions. The other four vary.

| Option | Sets per tier | For | Against |
|---|---|---|---|
| **One at a time** around P2.1 | 9 | Each change is read against P2.1 alone; few sets means less chance that the lowest median is luck (28 snapshots, a minimum over many sets favours noise) | Misses combinations |
| Full factorial (the values below) | 4 × 3 × 3 × 2 = 72 | Every combination | Many comparisons on 28 snapshots: the winner is likely the luckiest |
| On/off only (each of the 4 at P2.1's value or relaxed) | 16 | Simple | "Relaxed" has no value in the frozen text |

**Decided (owner, Dec 1): one at a time around P2.1, 9 sets per tier, P2.1
as set 0.** The same 9 sets for Safer, Mid and Lotto (the cross-sport Lotto
included). Nine sets per tier, not 18: PR #158's description said "18 sets
per tier", which was wrong; this list is the record.

| Set | Ask band | Spread cap | Legs per game | One prop per player | Changed from P2.1 |
|---|---|---|---|---|---|
| 0 (P2.1) | 0.75-0.95 | 3¢ | 3 | on | nothing |
| 1 | 0.70-0.95 | 3¢ | 3 | on | band floor down |
| 2 | 0.80-0.95 | 3¢ | 3 | on | band floor up |
| 3 | 0.75-0.90 | 3¢ | 3 | on | band top down |
| 4 | 0.75-0.95 | 2¢ | 3 | on | spread cap down |
| 5 | 0.75-0.95 | 4¢ | 3 | on | spread cap up |
| 6 | 0.75-0.95 | 3¢ | 2 | on | legs per game down |
| 7 | 0.75-0.95 | 3¢ | 4 | on | legs per game up |
| 8 | 0.75-0.95 | 3¢ | 3 | off | one prop per player off |

- **Every set keeps fixed:** eligible only (rule 1), one leg per capped event
  (rule 6), modeled pairs only (rule 9), rule 7's refusals, rule 11's floor,
  and each tier's leg counts and price window. §7 replaces §3's leg rules
  only. Set 8 still keeps rule 7: the pricer refuses a stat beside a sum that
  holds it. Sets 6 and 7 carry their own value into the `3 per game` count
  (2 or 4 times the scope's games).
- **The values** are one step either side of P2.1's, taken from the rules
  themselves, not from any data: the 5¢ band edges, 1¢ spread steps (2¢ and
  4¢), and one leg either side of 3 a game.
- **The band's top only steps down (0.90), never up.** Version 2's §0 records
  why: ordered by ask ÷ mid, the search bought 95¢ legs, the top of rule 3's
  band, "so every tier was a heavy-favourite parlay", and the windows were
  added to stop it. A top above 0.95 would add 96-99¢ legs, the direction v2
  moved away from.

**The tie rules (owner, Dec 1).** With modeled pairs only on in every set,
the frozen tie-break ("the larger share of modeled pairs") is always a tie:
every pair in every set is modeled. Recorded readings:
1. **Within 1 point of set 0 is a tie (the stricter reading under §0,
   decided Dec 1 before any M5 analysis).** A qualifying set whose median
   cost over fair is within 1 percentage point of set 0's (|median − set 0's
   median| ≤ 0.01) ties with set 0, and set 0 (P2.1) stays. A change wins
   only by more than a point. This applies only when set 0 itself qualifies
   (5 distinct tickets on 12 of the 14 days, 95% strictly above 1¢).
2. **Other ties** (equal medians among sets, none of them set 0, or set 0
   not qualifying): the larger share of measured (not prior or borrowed)
   pairs, P2.1's own §3 tie-break; then the set nearer P2.1, in set order.
   Every set 1-8 differs from P2.1 in exactly one rule, so nearness alone
   never separates two of them; set order does (lowest set number wins), and
   set 0 is first.

### Decision 3: what "12 of the 14 days" counts

What is frozen: "14 days from the day db/084 deploys" (§7) and "at least 5
distinct tickets on 12 of the 14 days". The design took one snapshot per slot,
twice a day, 28 in all (db/084, `m5_step0.md`): Nov 19 pm to Dec 3 am, which
touches **15 Chicago dates**, the first and last with one snapshot each.

| Option | A "day" | Threshold | For | Against |
|---|---|---|---|---|
| **A** | 14 consecutive pairs of snapshots (Nov 19 pm + Nov 20 am, ..., Dec 2 pm + Dec 3 am) | 12 of 14 | Exactly "14 days" and exactly the 28 snapshots; every day has two snapshots | A "day" crosses midnight Chicago |
| B | Each Chicago date with a snapshot | 12 of 15 | Calendar days | Looser: 15 chances for 12; two dates hold one snapshot |
| C | The 13 Chicago dates with both snapshots | 12 of 13 | Calendar days, all whole | Drops 2 snapshots of data; stricter than the frozen 12 of 14 |

**Decided (owner, Dec 1): A.** The 14 days are 14 consecutive 24-hour
periods from the first snapshot (Nov 19 16:30 Chicago), ending Dec 3 16:30
Chicago. Each holds two snapshots (a pm and the next am), so the 14 days are
exactly the 28 snapshots and the job's own cap. A set must draw at least 5
distinct tickets on **12 of the 14**. Of the readings that keep both "14" and
"12 of 14", A drops no snapshot (D, Chicago dates Nov 19-Dec 2, would drop
the 28th). §0's stricter reading then takes it over B (12 of 15). C rewrites
14 as 13.

**Shared with all three decisions (owner, Dec 1):**
- **A distinct ticket** is its set of (market, side), the identity the slate
  rule uses (CLAUDE.md §3).
- **"5 distinct tickets on a day"** counts, per tier and per set, the
  distinct tickets drawn over that day's two snapshots, every sport plus the
  cross-sport Lotto together. A ticket drawn in both snapshots counts once.
- **The 1¢ test is strictly above 1¢** (the audit's "above", stricter than
  §7's "at or above"): a ticket whose leg-implied price (the product of its
  side asks, the scored price) is exactly 1¢ counts against the 95%.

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
- Per tier and set: the median cost over fair (decision 1), the days with at
  least 5 distinct tickets (decision 3), the share of tickets strictly above
  1¢ (leg-implied price), how often the tick binds, hit probability (fair p),
  payout multiple, and the modeled-pair share, as the frozen output list says.
- **The rule (§7, frozen):** per tier, the set with the lowest median cost
  among those that draw at least 5 distinct tickets on 12 of the 14 days and
  stay strictly above 1¢ on 95% of tickets. Ties by §1's tie rules (owner,
  Dec 1): a qualifying set within 1 percentage point of a qualifying set 0
  ties with it, and set 0 stays; other ties go to the larger measured-pair
  share, then the lowest set number. The modeled-pair share is reported, but
  it is 100% in every set. If no set qualifies for a tier, that tier keeps
  P2.1.
- Also reported per tier: set 0's median, the winner's, and their difference,
  so the 1-point tie can be read off the output.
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
