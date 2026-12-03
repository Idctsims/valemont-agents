# Betting science audit (Chat 8, Phase 3.5, Workstream A, Step 0)

Read-only. No code, no schema, nothing stamped. Written 2026-11-13.

**Where the numbers come from.** Two sessions produced this file. The
evidence was gathered on 2026-11-12 (one read-only board snapshot at
20:01:50 UTC through `valemont_readonly`, a 12-call keyless Kalshi probe,
the source checks, and a 200-ticket-per-cell run through the shipped
pricer). That session ended before the write-up. This file was written on
2026-11-13 from its saved outputs. **Nothing was re-read or re-run on
Nov 13**, so every board number below is the Nov 12 snapshot.

**Every number in this file is the Nov 12 snapshot** unless it names
another source.

**Pending sources carry no weight (owner, 2026-11-13).** The E3 leg-count
figures, the maker-markup rise, E5 and the Bürgi detail (§2, §7) decide
nothing in any method until they are verified or measured by M1/M2.

The scratch scripts (`dump_board.py`, `analyze.py`, `kalshi_probe.py`) are
not committed. If Step 1 is approved they are rewritten under
`workers/scripts/research/` with the git hash in every output.

---

## 0. Summary

1. **The paper entry price is wrong in two ways, and the bigger one is not
   the fee** (D1, confirmed). The fee is charged per leg in our cost; Kalshi's
   combo series carry their own fee type, so it is charged once. That
   overstates cost by under 1% on a short ticket of favourites and by 10 to
   28% on long ones. The larger error runs the other way: we have no fill
   model at all, and the one outside study says real fills sit above the
   product of leg mids.
2. **98.9% of legs are Kalshi-tier** (15,435 of 15,613). On those, our
   "fair p" is Kalshi's own mid, so a ticket's expected value is exactly
   minus its costs. The page should show that cost, not a view (D4,
   confirmed).
3. **Which legs you pick moves the cost more than anything in the model.**
   Same leg counts, four ways of picking legs: a random Lotto has a
   leg-implied price below Kalshi's minimum tick on 100% of tickets. A Lotto
   of 0.75–0.95 legs with spreads of 3¢ or less costs about 25% over fair. A
   Safer ticket built the same way costs about 7% (D9, confirmed on our
   board; the real quoter markup is still to measure).
4. **No espn-tier edge survives a change of de-vig method** (D5, confirmed).
   Of 140 legs, 15 show a positive edge under power, 1 under all four
   methods, and 0 reach 2¢ under any. Both edges claimed on Nov 12 change
   sign under three of the four.
5. **The copula is not the problem at Lotto length** (D8, mostly refuted).
   The PSD shrink never fired in 2,400 tickets. Monte Carlo error is under
   0.6% on sensibly built Lottos. What is weak is coverage: 47 to 76% of
   same-game pairs on any-sport tickets are unmodeled.
6. **Parlay-level results cannot judge anything for years** (D11, confirmed
   by arithmetic: about 1,500 Lottos to tell a 5% hit rate from 3.5%).
7. **Six decisions are the owner's** before any measurement runs (§1,
   J1–J6). The main one: Kalshi's public history lists newest first, so
   reaching pre-July combos means paging past reserve-dated rows.

---

## 1. Data-rights table

Rules applied: CLAUDE.md "The reserve" (Kalshi events dated 2026-07-01
onward are unread in exploration); RECURRING "Archive" (2026 NFL props
archive is store-only until 2027-01-20); §8 (2025 NFL and the spent
holdouts are not re-fit); §5 (inspection only through `db_inspect`).

| Dataset | Range | Read for this purpose? | Rule that decides |
|---|---|---|---|
| Our `kalshi_board`, `leg_consensus`, `book_lines`, `combo_requests`, `combo_quotes` | current rows; `book_lines` from 2026-11-09 | **Yes** | The app's own operating tables, read through `valemont_readonly`. Open markets, no outcomes. |
| Kalshi settled combos (`/historical/markets`, MVE) | closed before 2026-07-01 | **Yes, with J1** | Before the reserve wall. |
| Kalshi settled combos | closed 2026-07-01 onward | **No** | The reserve. This blocks the before/after 2026-08-20 comparison (J2). |
| Kalshi settled singles and their candles, non-NFL | closed before 2026-07-01 | **Yes** | Before the wall; not a spent holdout. |
| Kalshi settled NFL singles and combos, 2025 season | 2025-09 to 2026-02 | **Owner call (J3)** | §8: 2025 NFL is not re-fit for a strategy. A fill model is not a strategy fit, but the outcomes are the same games. |
| `KXNCAAFTOTAL` through 2026-09-27 | spent | **No** | Spent on the CFB holdout. |
| 2026 NFL props archive (Postgres weeks 1–5, Storage weeks 6–18) | 2026 season | **No. Never.** | Store-only until 2027-01-20. |
| NBA box scores (nba_api) | 2023–24, 2024–25, 2025–26 | **Yes** | Not Kalshi data, not a holdout. |
| NHL box scores | 2023–24 to 2025–26 | **Yes** | Same. |
| NFL box scores (nflverse) | 2022–2024 | **Yes** | Before 2025. |
| NFL box scores | 2025 | **Owner call (J3)** | Same rule as above. |
| NFL box scores | 2026 | **No** | Forward data for F1/F2; no interim look. |
| Soccer box scores | any | **Not planned** | No measured source identified; the priors stay, labelled. |
| The Odds API, live | current | **Yes, inside 450 credits** | Phase 2 guard. No historical endpoint. |

Judgment calls for the owner:

- **J1. Paging past the reserve.** `/historical/markets` has no date
  filter and returned newest first (closes of 2026-09-12 on the default
  call, 2026-08-18 for `KXMVESPORTSMULTIGAMEEXTENDED`). Reaching April–June
  2026 means receiving July–September rows. Proposal: the crawler reads
  only `close_time` on a row, discards it unparsed if it is on or after
  2026-07-01, and logs the count discarded. Is that acceptable, or does
  receiving the rows cross the wall?
- **J2. The maker-fee comparison.** The before/after 2026-08-20 split in M1
  is entirely inside the reserve. Either it is dropped (E1's April–June
  numbers stand as a floor) or the owner opens combo fills from
  2026-07-01 to 2026-09-12 for the fill model only.
- **J3. 2025 NFL.** May 2025-season NFL combos and box scores be read for
  the fill model and for rho? Without them NFL rho comes from 2022–2024
  only and the NFL fill model from nothing before July.
- **J4. The Nov 12 probe printed reserve-dated combo titles.** For rows
  closing on or after 2026-07-01 the probe printed keys and the title (the
  leg labels), not results, prices or settlement values. Recorded here so
  it is on file; say if titles count as reading.
- **J5. Per-series crawl.** Older collections are separate series
  (`KXMVENBASINGLEGAME` returned 2026-06-14; `KXMVENFLMULTIGAMEEXTENDED`
  returned 2025-11-18). Crawling by series avoids most of J1 for the NBA.
- **J6. Pinnacle.** See M4: adding the `eu` region to NBA mainlines costs
  about +90 credits a month, taking the plan to about 430 of 450.

---

## 2. Source check

"Verified" means the source itself was opened and says this. "Snippet"
means only a search result's summary was seen. Nothing here was reproduced.

| | What it claims | Status | What it does not show |
|---|---|---|---|
| E1 | 8.93M settled combos, 2026-04-03 to 06-01; maker edge +3.3¢ equal-weight, +2.1¢ volume-weight; peak near +6¢ at 20–35¢; gone above 70¢; same-game +4.1¢ vs +2.9¢; fills +1.1¢ (cross-game) and +2.5¢ (same-game) over the product of leg mids | **Verified** against the repo README (jsteng19/kalshi-combos-research). Not reproduced. | Whether edge is net of fees (it says trade prices are before fees). Nothing after June 1, so nothing under the maker fee. No breakdown by leg count in the README. It used signed REST and a WebSocket collector for RFQ fills; we have no key. |
| E2 | Cross-game combos priced near 20¢ independent resolved YES about 16%; about 3¢ of the 4.7¢ gap is YES legs resolving under their mid | **Verified** in the same README. | Whether the remainder is dependence or selection. |
| E3 | Implied edge about 2.5% on 2 legs, about 25% past 10; $0.01 charged on combos up to 20 legs; 15-leg NFL combos at 26.4% implied vig (Citizens) vs 23.9% at DraftKings | **Snippet only.** rg.org, Gambling Insider and DeFiLlama all returned 403. | Method, sample, dates. |
| E3 | Combo maker fee from 2026-08-20 at 50% of the taker fee | **Snippet, plus our own probe:** `/series/KXMVESPORTSMULTIGAMEEXTENDED` returns `fee_type: quadratic_with_combo_maker_fees`, multiplier 1. | The rate itself in a primary document. Kalshi's fee schedule PDF was not opened. |
| E3 | Maker markups on uncorrelated combos rose from about 0.55% to about 3.1% | **Not verified.** Source page returned 403. | |
| E4 | Bürgi, Deng, Whelan: favourite–longshot bias, low-priced contracts win less than break-even, takers lose more than makers, 300k+ contracts | **Abstract level.** The PDF could not be read (no PDF library on this machine). | The "worst under 10¢" figure, any sports-only table. |
| E4 | Kalshi's calibration paper (Aug 2026), 2,243,741 markets, good aggregate calibration | **Snippet.** Sports section not read. | |
| E4 (added) | Le, arXiv 2602.19520: sports calibration slopes 0.90–1.10 at short horizons, 1.74 past one month | **Snippet.** | |
| E5 | Kalshi's de-vigged winner price a median 0.75 points from Pinnacle over 88 fixtures | **Not found.** One search, no source. Treat as unsupported. | |
| E6 | Pinnacle is in The Odds API's `eu` region, key `pinnacle`, "odds are from public website which may incur a delay" | **Verified** on the-odds-api.com. Cost = markets × regions is from our own Phase 2 Step 0, not that page. | Props coverage for Pinnacle. |
| E7 | Parlay EV is the product of leg ratios; straights beat parlays under Kelly | Arithmetic stands. The two citations were not opened. | |
| E8 | Practitioners measure rho from past games, pool, shrink, fit walk-forward | **Not verified.** nba-hub's landing page shows `data/`, `research/`, `models/`, `tools/` and no licence; its method is not visible there. The other repos were not opened. | |
| E9 | Settled combos with leg sets are public | **Verified by probe** (§3). One correction: the per-leg `yes_settlement_value_dollars` in the spec was **absent** on every sampled row. Legs carried `event_ticker`, `market_ticker`, `side` only. Leg outcomes must be joined from each leg's own market. | |

---

## 3. Kalshi's mechanics, from primary sources and the probe

Probe: 12 calls, keyless, 2026-11-12, through `venues/kalshi/client.py`.
`/historical/markets` backed off six times (2 s to 60 s) before answering.

| Question | Answer | Source |
|---|---|---|
| Combo taker fee basis | One fee on the combo's own price. Combos are their own series with `fee_type: quadratic_with_combo_maker_fees`, multiplier 1; the taker model is 0.07 × P × (1 − P) at the combo price. | Probe (`/series/…`); RFQ doc: the contract count is sized so cost "including your taker fee" fits the target. **The first real fill should confirm it.** |
| Maker fee | Exists on combo series (the fee type's name). Rate not in the API docs. | Probe. Rate: snippet only. |
| Minimum price and tick | Current collections: `center_deci_edge_centi_cent`, steps of $0.0001 below 1¢ and above 99¢, $0.001 between. Older collections: $0.001 throughout. | Probe (`/multivariate_event_collections`). |
| Maximum legs | Collection `size_min` 2, `size_max` 0 (no cap stated). Per event, `size_max` 1 on the sampled events. On our board 2,824 of 6,541 eligible legs sit in events capped at 1 leg; 3,717 have no cap recorded. | Probe; board. Help page states no maximum. |
| Settlement | "Combos resolve to the product of the underlying positions, paying out a maximum of $1.00." Any leg at $0 pays $0. The collection says "Scalar outcomes are multiplied (rounded down)". | help.kalshi.com/markets/combos; probe. |
| Did not play | The leg "resolves to its last fair price as determined by the Exchange". "A DNP does not on its own refund or cancel the combo." | Help page. |
| Protected props | Settle at fair price if the player plays the first half, not after, and has not reached the target. | Help page. |
| Postponed game | Not addressed on the combos page. | Pending. |
| Quoting | RFQ. Quotes private per maker; all combo markets use a 3 s confirm and 1 s execution window. | RFQ doc. |
| Public without a key | `/historical/cutoff`, `/historical/markets` (MVE included by default), `/historical/trades`, `/events/multivariate`, `/multivariate_event_collections`, `/markets?mve_filter=only`. `/communications/rfqs` returns 401. | Probe. |
| History cutoff | Markets and trades settled before 2026-09-13 are in the historical tier. | Probe. |
| `combo_quoters` | `active_quoters` was empty on all 914 eligible events. It carries no signal today. | Board. |

Field shapes: a settled combo carries `mve_collection_ticker`,
`mve_selected_legs` (list of event, market, side), `result`,
`settlement_value_dollars`, `last_price_dollars`, `volume_fp`,
`open_time`, `close_time`, `price_ranges`. A trade carries `ticker`,
`count_fp`, `yes_price_dollars`, `no_price_dollars`, `taker_outcome_side`,
`taker_book_side`, `created_time`, `is_block_trade`.

---

## 4. D1–D13

Board: 15,613 binary legs; 10,051 not started; 6,541 combo-eligible
(Basketball 3,312, Football 1,581, Hockey 1,182, Soccer 379).

Synthetic tickets: 200 per cell through the shipped pricer, four ways of
choosing legs:

- **A** any sport, random legs
- **B** NBA that night, full-game lines and props
- **C** any sport, the side's ask between 0.75 and 0.95
- **D** as C, and the leg's spread 3¢ or less

| | Verdict | Evidence |
|---|---|---|
| **D1** | **Confirmed**, both halves | (a) `consensus/combo.py:84-87` returns ask + fee per leg and the quote multiplies them. Fee once instead: the per-leg version is higher by a median 0.7% (C, Safer), 3.0% (C, Mid), 9.7% (C, Lotto), 19% (B, Mid), 28% (B, Lotto). (b) No fill model exists. **Only one real quote is on record, not 20** (request 89, 3 legs): stored cost 12.54¢; product of asks 11.33¢; fee once 12.03¢; our fair 16.67%. By our numbers that ticket is 4.6 points under fair, and it is a same-game ticket, where E1 puts fills 2.5¢ over the product of mids. |
| **D2** | **Confirmed** | `apps/web/src/lib/betting/combo.ts:128` prints "Build manually: …"; `combo.py:369-382` sets the status. A not-eligible ticket still gets a product-of-legs cost as if one ticket existed. |
| **D3** | **Structure confirmed; size cannot tell yet** | Cross-game joint is the product by design (`docs/correlation.md`). 98.86% of legs are Kalshi-tier. E2's shortfall is one unreproduced study; M3a measures it. |
| **D4** | **Confirmed** | Per-leg cost over p, Kalshi-tier, eligible, not started (median (ask + fee) / p): under 10¢ 1.42; 10–25¢ 1.20; 25–50¢ 1.09; 50–75¢ 1.05; 75–90¢ 1.036; 90–97¢ 1.026. With spreads of 3¢ or less: 1.28, 1.12, 1.07, 1.04, 1.022, 1.014. |
| **D5** | **Confirmed** | 140 espn legs recomputed under power, multiplicative, Shin, additive. Positive edge: 15, 14, 7, 7. Positive under all four: 1. At 2¢ or more under any method: 0. Power-positive that change sign elsewhere: 14 of 15. The two claimed that day (UMKC at George Mason, both sides) read +0.33¢ under power and −0.4 to −0.6¢ under the other three. Method spread in p: median 0.67¢, p90 2.3¢, up to 2.7¢ when the favourite is 0.8 or more. DraftKings' median overround on these: 4.3%. |
| **D6** | **Confirmed** | 0.7 / 0.3 and power are owner decisions of Nov 9 (`docs/consensus.md`). `book_lines` starts 2026-11-09 (1,755 rows): no history to fit on. Forward test in §6, M4. |
| **D7** | **Confirmed in kind; the 58.6% figure not reproduced** | Per `docs/correlation.md`: NBA rows external, the rest priors or borrowed. Measured here: NBA main slices 0% unmodeled (5,089 of 5,089 pairs measured, cell B Lotto); any-sport tickets 41% to 76% of same-game pairs unmodeled. The 58.6% in the brief is over all NBA binary legs, periods included, and was not recomputed. |
| **D8** | **Mostly refuted** | PSD shrink below 1: 0 of 2,400 tickets. Monte Carlo relative SE on C and D Lottos: median 0.23–0.29%, max 0.55%, never needing 1M draws. It breaks only on tickets that should not exist: random Lottos (fair p median 2e-7; SE up to 71%; 1M draws on 26 of 200). Fair over naive on a C Lotto: median 1.000, p10 0.968, p90 1.037. So the copula moves a well-built Lotto by about ±3%, and unmodeled zeros are the larger gap. |
| **D9** | **Confirmed on our board** | Lotto, cost at product of asks plus one fee, over our fair: A +823%; B +924%; C +92%; D +25%. Mid: A +112%, B +158%, C +38%, D +14%. Safer: A +55%, B +72%, C +16%, D +7%. Leg-implied price under 1¢: 100% of A and B Lottos, 0% of C and D. A and B Lottos sit below the $0.0001 tick itself (median 1e-6 and 7e-6). D Lottos land at a median 7.7¢ with fair p 6.5% (about 15×). None of this includes the quoter's markup. |
| **D10** | **Cannot tell yet** | No generator exists. It is a rule to write, with standard errors clustered by game. |
| **D11** | **Confirmed by arithmetic** | To tell a 5% hit rate from 3.5% (a 30% cost) at 5% significance and 80% power takes about 1,500 tickets. |
| **D12** | **Confirmed** | §3. A combo can settle fractional; nothing voids. Phase 4's resolver must take proceeds as settlement value × contracts and record a fractional result as `partial`. `resolutions.outcome` already allows it. |
| **D13** | **Cannot tell yet** | The board keeps no history. One cross-section (Nov 12, 20:01 UTC), events combo-eligible by hours to start: Basketball 0–3 h 15/32, 3–6 h 198/344, 12–24 h 12/54, over 24 h 116/228; Hockey 3–6 h 63/172, 12–24 h 0/36; Football 3–6 h 48/92. Eligibility is not simply "near game time". M5 logs it forward. |

---

## 5. What the brief missed, and the ranking

Added findings:

- **N1. Spread width is the largest cost we control.** On legs priced
  0.75–0.90, the half-spread is a median 2.0¢ against a 1.0¢ fee. Limiting
  legs to spreads of 3¢ or less cuts a Lotto's cost over fair from +92% to
  +25% with the same price band (C vs D).
- **N2. The board was stale when read.** 5,640 of 5,705 Basketball
  Kalshi-tier legs were flagged `stale_kalshi` at the snapshot, because the
  refresh covers only events within 3 hours of start. Any ticket priced
  from stored rows off-hours is priced on old asks. Phase 4's re-quote
  before selection (owner, Nov 9) is required, not optional.
- **N3. One leg per event.** 2,824 eligible legs sit in events capped at
  one leg, and 270 are YES-only. The generator needs both as hard
  constraints, or tickets come back "build manually".
- **N4. A ticket under the tick cannot be priced fairly at all.** Below
  $0.0001 leg-implied, any quote is a multiple of fair.
- **N5. `combo_quoters` is empty everywhere.** Drop it as a signal.
- **N6. The brief's "20 real quotes" do not exist.** One real quote is on
  record. Quote-vs-fair starts from zero.

Ranking, by how much each moves a ticket's stated probability or cost:

| Rank | Finding | Size |
|---|---|---|
| 1 | Leg selection (D9, N1, N4) | Cost over fair from +7% to over +900% at fixed leg counts |
| 2 | No fill model (D1b) | Unknown; E1 says +1.1¢ to +2.5¢ per ticket before the maker fee, which is 15–30% of a 7.7¢ Lotto |
| 3 | Kalshi-tier p is the mid (D3, D4) | E2 suggests about 3¢ per 20¢ on cross-game YES picks; unmeasured by us |
| 4 | Fee per leg (D1a) | +0.7% to +28% of cost |
| 5 | Stale prices (N2) | Up to the full spread per leg |
| 6 | De-vig method (D5, D6) | 0.7¢ median, 2.7¢ worst, on 1.1% of legs |
| 7 | Rho coverage (D7) | About ±3% of a well-built Lotto's p; more on same-game Safer tickets |
| 8 | Copula numerics (D8) | Under 0.6% |

---

## 6. Measurement plan for Step 1

All of it runs on the owner's machine. Kalshi calls are keyless and paced
at about one a second. Decision rules are written here, before any number
exists.

**M1. Fill model.**
- Question: what does a combo actually fill at, against the product of its
  legs' mids at fill time?
- Data: settled combos closed before 2026-07-01 (J1, J5), their trades
  (`/historical/trades?ticker=`), 1-minute candles for each leg.
- Method: first reproduce E1's headline on April–June 2026. Then fill
  minus product of mids by leg count (2, 3–5, 6–10, 11–20), same-game vs
  cross-game, combo price band, sport.
- Sample: about 20,000 traded combos, sampled uniformly by day. Roughly
  200 list pages, 20,000 trade calls, 60,000 candle calls: about 22 hours
  of paced calls, split over several nights. Zero Odds API credits.
- Decision rule: if our equal-weight maker edge on E1's window is within
  ±1.0¢ of +3.3¢, E1 is reproduced and `expected_quote` is frozen as the
  product of mids plus the measured premium per cell, with its interval.
  If it is outside ±1.0¢, stop and report before using either number. A
  cell with fewer than 300 combos gets no number: it borrows the next
  shorter leg-count cell and is labelled borrowed.
- Not answerable inside the wall: the effect of the maker fee (J2).

**M2. Leg calibration map.**
- Question: do Kalshi-tier mids need a correction before they are
  multiplied?
- Data: settled singles before 2026-07-01, NBA and NHL (NFL under J3), by
  family: winner, spread rung, total rung, player prop rung. Pre-game mid
  from the last 1-minute candle at or before the scheduled start.
- Sample: about 30,000 markets, one candle call each: about 9 hours.
- Method: realized rate against mid in ten price bands; fit g(mid) on the
  first 70% of dates, test on the last 30%.
- Decision rule: adopt g for Kalshi-tier marginals only if it lowers
  out-of-sample log loss by at least 0.5% relative to the raw mid in the
  same family and sport, and the improvement's bootstrap 95% interval
  (clustered by game) excludes zero. Otherwise keep the mid and publish
  the bias table as a display-only warning.

**M3a. Cross-game joint.**
- Question: is E2's shortfall selection or dependence?
- Data: M1's combos, with leg outcomes joined from each leg's own market.
- Method: realized combo rate against the product of the legs' realized
  band rates from M2 (which removes leg-level bias), for combos with
  every leg in a different game.
- Decision rule: if the realized joint is within its 95% interval of that
  product, cross-game stays independent and the whole shortfall is
  credited to M2's map. If it is below, a single cross-game haircut per
  leg-count cell is added to `expected` hit probability and labelled as
  measured selection, not dependence.

**M3b. Same-game rho.**
- Data: NBA 2023–24 to 2025–26 and NHL the same seasons; NFL 2022–2024
  (2025 under J3). Free public box scores; no Kalshi calls.
- Method: latent-normal (tetrachoric) correlation at representative
  lines, pooled by relationship class, shrunk by n / (n + 200), a
  bootstrap interval on every row. Reproduce 20 of nba-hub's NBA rows
  first.
- Decision rule: a measured row replaces a prior only if n is 500 games
  or more **and** its 95% interval excludes the prior. Otherwise the prior
  stays and keeps its label. If fewer than 15 of the 20 nba-hub rows
  reproduce within ±0.05, the NBA table is re-measured from scratch and
  the external one retired.

**M4. De-vig robustness and the blend.**
- Data: `book_lines` (ours), growing daily. No calls.
- Method: method spread by lopsidedness and book (already 1,755 rows:
  median 0.05¢ when the favourite is 0.5–0.6, 2.6¢ at 0.9 and above).
- Decision rule, fixed now: **an edge is claimed only if it is positive
  under all four methods and at or above the margin under the least
  favourable one.** On Nov 12 that rule would have claimed nothing.
- The blend weight is a forward test, not a fit: log loss of books-median,
  Kalshi closing mid, and blends at 0.5, 0.7, 0.9, on legs committed in
  Phase 4, by sport and family. Stopping rule goes in the draft
  pre-registration: no weight is changed before 500 resolved legs in a
  cell.
- Pinnacle (J6): `eu` on NBA mainlines only is about +90 credits a month
  (about 430 of 450). Not affordable for props.

**M5. Ticket construction and timing.**
- Problem: there are no archived boards. The board is pruned.
- Data: a lean snapshot of eligible, not-started legs at 10:30 and 16:30
  Chicago for 14 days, taken by a research script through
  `valemont_readonly` (about 1.5 MB each, about 42 MB of egress in total).
  Each snapshot also logs eligibility by hours to start (D13).
- Method: simulate each tier under candidate rules: ask band, spread cap,
  one prop per player, maximum legs per game, modeled pairs only,
  eligible only, one leg per capped event. Output per rule set: cost =
  `expected_quote` + fee − fair p, hit probability, payout multiple, how
  often the tick binds.
- Decision rule: per tier, the rule set with the lowest median cost over
  fair, among those that can draw at least 5 distinct tickets on 12 of the
  14 days and whose leg-implied price is above 1¢ on 95% of tickets. Ties
  go to the set with the larger share of modeled pairs.
- **Result (Dec 3): P2.1 stays in every tier.** See §11.

Totals: 0 Odds API credits for M1–M5 as planned (+90 a month only if J6 is
approved). About 110,000 Kalshi calls over several nights. About 42 MB of
Supabase egress.

---

## 7. Not verified

Recorded as pending, not as passed:

- The Bürgi–Deng–Whelan numbers, Kalshi's calibration paper's sports
  section, every E3 figure except the maker fee's existence, E5, and E8's
  repos.
- The combo maker fee's rate, and that the taker fee is one quadratic fee
  on the combo price, in a primary document. The first real fill settles
  the second.
- How a combo settles when a game is postponed.
- That `/historical/markets` can be walked back to April 2026 by cursor
  alone (only the first page of each series was read).
- Nothing in this file was re-read on 2026-11-13.

---

## 8. Owner decisions, 2026-11-13

- **J5: yes.** Per-series crawl first, everywhere it works.
- **J1: yes, as a fallback only.** The crawler reads `close_time`, discards
  a reserve-dated row before any other field is parsed, logs the count and
  writes nothing. A test proves a reserve row never reaches the parser.
- **J2: the before/after split is dropped.** The reserve stays closed. The
  combo maker fee (50% of the taker fee, on the combo price) is added to
  `expected_quote` as a stated lower bound, labelled an assumption. A
  forward collector of combo fill prices and leg mids is designed, not
  started: prices only, outcomes unread until a pre-registration.
- **J3: yes, fitting only.** 2025-season NFL combos (fill model) and box
  scores (rho) may be read as training data. Nothing from 2025 is cited as
  validation anywhere. Recorded in CLAUDE.md §8.
- **J4: a disclosed touch, not a read.** Recorded in CLAUDE.md. Probes
  filter by `close_time` before printing from now on.
- **J6: no.** The plan stays at about 340 credits. M4 still reports what a
  sharp anchor would change, with no spend.
- **ESPN-tier legs never claim edge, effective now.** The number is
  displayed and nothing is claimed. Only the books tier can claim, and only
  if it passes the four-method test (§6, M4).
- **Step 1 crawl:** resumable, adaptive pacing, stop and report if 429s
  pass 2%; raw rows to a gitignored local folder, never Supabase. A report
  after each study; a surprise stops the line. M1 and M2 start first.
- **§6 as amended by these decisions:** M1 has no before/after 2026-08-20
  cell. M4 spends nothing on Pinnacle.

---

## 9. The M1 listing as crawled (2026-11-14)

Counts only. No fill, price or outcome has been analyzed; the trades and
candle stages have not run.

Kept combos (a 10% ticker-hash sample of traded combos, de-duplicated), by
cell, from the series crawled so far:

| | 2-5 legs | 6-10 legs | 11+ legs |
|---|---|---|---|
| Same-game | 32,094 | 13,136 | 2,085 |
| Cross-game | 8,226 | 5,208 | 1,491 |

**The cross-game fill sample is 2025 NFL only (owner, 2026-11-14).** Of the
14,925 kept cross-game combos, 14,821 are `KXMVENFLMULTIGAMEEXTENDED`
(closes 2025-10-05 to 2025-11-18), 101 `KXMVENFLMULTIGAME` and 3
`KXMVENBAMULTIGAMEEXTENDED`. That sample is:

- **fitting-only under J3** (2025-season NFL): nothing from it is cited as
  validation of anything;
- **pre-maker-fee** (the combo maker fee starts 2026-08-20; J2);
- **one sport.** A multi-sport or non-NFL cross-game ticket priced from it
  is an **extrapolation**, and the page must say so on every such ticket
  until better data exists.

What is not in it, and why:

- `KXMVESPORTSMULTIGAMEEXTENDED`, the multi-sport cross-game series: 150
  pages (150,000 rows) read, every row reserve-dated and discarded; it has
  not reached a pre-July row. Not paged further (owner, Nov 14).
- `KXMVECROSSCATEGORY` and its shards: skipped by the owner (713,000 and
  2 x 150,000 reserve-dated rows discarded, 0 kept). Reopened only by the
  owner's say-so.
- `KXMVENFLSINGLEGAME`: unfinished when this was written (657 pages, kept
  closes 2026-01-12 to 2026-01-19, the playoffs).
- 3,934 kept combos sit on tournament or award events, not games (college
  basketball 3,027, Oscars 754, Grammys 85, 68 in NBA single-game): the
  same-game / cross-game split does not apply to them.

The same-game sample is NBA 2025-26 (`KXMVENBASINGLEGAME`, closes
2025-11-19 to 2026-06-14, complete) and NFL 2025 (fitting-only).

E1's source (jsteng19/kalshi-combos-research) publishes no data, no result
tables and no licence (checked 2026-11-14: code, notebooks and chart
images only; its pipeline needs Kalshi credentials). Its April-June 2026
numbers stay cited, unreproduced, and cannot be reused as data.

---

## 10. Disclosed early use of M5's snapshots (recorded 2026-11-30)

**M5's board snapshots were read and a draft rule set was run against them
before the 14 days ended.** The owner's rule was that nothing runs against
M5 data until the last snapshot is taken (Dec 3, 10:30 Chicago). This
section records what happened, in the shape of the Nov 12 reserve touch
(CLAUDE.md §8).

- **When and where:** Thu Nov 26, 09:35 to 10:04 UTC, in a Claude Code
  session (`1db886c2`). The owner asked it to research how the parlays are
  built and how to improve them. The work ran in the main checkout and in
  the `valemont-agents-p3` worktree (branch `parlay-p3-draft`).
- **What was read** (through `db_inspect`, as `valemont_readonly`):
  - the column lists of the three `research_board_snapshot*` tables;
  - the snapshot list: the **13 real snapshots then taken**, ids 12, 13,
    20, 21, 22, 27, 28, 29, 30, 31, 36, 39 and 48 (Nov 19 pm to Nov 25 pm,
    every slot);
  - per snapshot, the count of all legs, of "banded" legs (YES ask - YES
    bid <= 3c and one side's ask between 75c and 95c), and of books-tier
    and espn-tier legs.
- **What was dumped:** every banded leg of those 13 snapshots, with its
  event (ticker, game, series, sport, league, minutes to start, combo cap,
  YES-only, exclusive) and its prices (bid, ask, both fees, fair p, tier),
  to a local file (`legs.tsv`, 9,458,646 bytes) in that session's
  scratchpad. Nothing was written to the database.
- **What was run:** a draft rule set ("P3", `consensus/parlay_p3.py`,
  `scripts/parlay_p3_dryrun.py`; uncommitted) on one snapshot (31), then on
  all 13, writing `one.json` and `all.json` to the same scratchpad. Its
  summaries (tickets drawn per tier, fallback prices, Football games per
  snapshot) were shown in that session. A draft text,
  `docs/drafts/preregistration_parlays_v3.md` (untracked in that worktree),
  was written from them.
- **What was not read:** no outcome. M5's tables hold prices only; no
  settlement, resolution or result was read for any snapshot leg.
- **Nothing was stamped or committed:** no `preregistrations` row since
  db/090 (20:15:20 UTC Nov 24) and no migration since db/095 (21:06:10 UTC
  Nov 25), read via db_inspect on Nov 30. The draft is on no branch and in
  no PR. The worker never ran it.

**Owner decisions, 2026-11-30:**

- The draft P3, its dry-run outputs and the dumped legs are **discarded as
  inputs**: not merged, not reused, not cited. The `valemont-agents-p3`
  worktree is left untouched, as the record of what was done.
- **P3 is written after Dec 3 only from the frozen §7 analysis of
  `docs/preregistration_parlays.md`, run once** on the 28 snapshots.
- **"Never empty" is not a rule.** An empty slot stays recorded with its
  binding rule, as stamped §2 says. The Nov 26 session had taken the
  owner's "I don't want empty tickets" as a standing rule; it is not one.

---

## 11. M5 result (run 2026-12-03; owner-reviewed: P2.1 stays in every tier)

**Owner, 2026-12-03: P2.1 stays in Safer, Mid and Lotto (step 6a).** No P3
is drafted. The `valemont-agents-p3` worktree stays unused (§10).

### 11.1 What ran, in order

- **The 28th snapshot:** Dec 3, 10:30 Chicago. 28 real snapshots, Nov 19 pm
  to Dec 3 am.
- **The freeze:** `workers/scripts/research/m5_analysis.py`, commit `4015728`.
  It was committed before anything read an M5 row, and implements
  `docs/preregistration_parlays.md` §7 and §6 M5's decision rule above.
- **The export:** `workers/scripts/research/m5_export.py`, read only
  (`valemont_readonly`, one REPEATABLE READ transaction, rolled back).
  - **Time:** exported at **16:38:54 UTC Dec 3** (`exported_at` in
    `docs/research/m5_export_manifest.json`, manifest sha256
    `ac2310eb…894b`). Commit `dc6331c`'s message says "~17:0x UTC"; that is
    wrong, and this line corrects it. db/102's header was already right.
  - **Files:** gzipped CSV in `research_data/m5/` (gitignored), with the same
    objects in the private bucket under `research/m5/2026-12-03/`.
  - **Rows:** snapshots 28, events 31,782, legs 489,861, eligibility 1,079,
    and `series_league` (context for R6) 229.
  - **Checks:** each file's row count and md5 equal the database's,
    computed in the same transaction. Each object's size and ETag were
    checked by HEAD.
- **The first run of `4015728` REFUSED. No result existed.**
  - **When:** ~16:52 UTC.
  - **Where it stopped:** in the day count (`days_of`), after the input
    check and after the snapshots were built. That was before any ticket
    was built or any cost computed, and it wrote no output.
  - **The refusal:** "days are not 14 x 2 snapshots: {0: 2, 1: 3, 2: 2,
    3: 2, 4: 2, 5: 2, 6: 2, 7: 1, 8: 2, 9: 3, 10: 2, 11: 2, 12: 2, 13: 1}".
  - **Why:** days were counted in exact 24 h steps from the first
    `taken_at`. Each slot fires at its scheduled minute, but sub-second
    jitter put a snapshot a fraction of a second on the wrong side of a
    24 h boundary.
- **Amendment A1 (owner-approved, before any result): commit
  `6fdea6705b94d3dcd4ed3318e99984b607f6df77`.**
  - **The one change:** days are counted from each `taken_at` rounded down
    to the minute (`_minute`). R7's clock stays the exact `taken_at`.
  - **Recorded in:** the script's docstring, with the refusal.
  - **Test:** `tests/test_m5_analysis.py` gains the jitter case; 14 tests
    pass.
- **The run, once, on A1:** exit 0 at ~17:28 UTC.
  - **Output:** `research_data/m5/m5_analysis_output.json`, 2,599,261 bytes,
    **sha256 `cb9991b9547be4d7bb32b81e9f5a341d4c8c88f2afaefc0c1813682169ed04fd`**.
  - **Inputs:** git `6fdea67`, rho `13e087a4ee2e`.

### 11.2 The readings the script applies (R1–R7)

- **R1:** the snapshot's bid and ask stand in for the re-quote, with no age
  drop. A leg with no ask, or no two-sided quote, fails.
- **R2:** consensus p is the snapshot's own (`leg_consensus_for` when the
  snapshot was taken).
- **R3:** the median cost and the 1¢ share are taken over every ticket
  drawn, one per snapshot × tier × scope result. A ticket drawn in two
  snapshots counts twice, but only once in the distinct-ticket count.
- **R4:** the measured-pair share is pooled over all same-game pairs of the
  set's drawn tickets in the tier. With no pairs, the share is 1.0.
- **R5:** a prop's player is its ticker tail before the last `-`; a tail with
  no `-` has no player (16,104 prop tails). The market ticker is the event
  ticker plus the tail; an empty tail is the event's own ticker (db/075).
  Kinds are g / p / o.
- **R6:** the league comes from `kalshi_series_board` where the series has a
  row, otherwise from `sports.kalshi_board.league_of` (5,780 legs used the
  latter).
- **R7:** a snapshot's clock is its `taken_at`, and a leg's start is
  `taken_at` + `starts_in_min`.

### 11.3 The 9 sets per tier

How to read the tables:

- **Cost** is the median of (scored price + taker fee) / fair p − 1.
- **Days** counts days qualifying (5 or more distinct tickets), out of 14.
- **>1¢** is the share of tickets strictly above 1¢.
- **Measured** is the measured-pair share.
- **n** is the number of tickets drawn.
- A set **qualifies** with 12 days or more and >1¢ at 95% or more.

**Safer**

| Set | Change | Cost | Days | >1¢ | Measured | n | Qualifies |
|---|---|---|---|---|---|---|---|
| 0 | nothing (P2.1) | 0.0685 | 14 | 100% | 21.8% | 123 | yes |
| 1 | band floor down | 0.0638 | 14 | 100% | 20.3% | 137 | yes |
| 2 | band floor up | 0.0741 | 14 | 100% | 28.6% | 112 | yes |
| 3 | band top down | 0.0685 | 14 | 100% | 11.4% | 123 | yes |
| 4 | spread cap down | 0.0685 | 14 | 100% | 22.7% | 121 | yes |
| 5 | spread cap up | 0.0688 | 14 | 100% | 22.4% | 126 | yes |
| 6 | legs per game down | 0.0691 | 14 | 100% | 27.1% | 123 | yes |
| 7 | legs per game up | 0.0684 | 14 | 100% | 13.6% | 127 | yes |
| 8 | one prop per player off | 0.0684 | 14 | 100% | 23.0% | 123 | yes |

**Mid**

| Set | Change | Cost | Days | >1¢ | Measured | n | Qualifies |
|---|---|---|---|---|---|---|---|
| 0 | nothing (P2.1) | 0.1063 | 14 | 100% | 32.8% | 101 | yes |
| 1 | band floor down | 0.1031 | 14 | 100% | 32.8% | 119 | yes |
| 2 | band floor up | 0.1209 | 11 | 100% | 56.2% | 81 | **no** |
| 3 | band top down | 0.1049 | 14 | 100% | 33.7% | 105 | yes |
| 4 | spread cap down | 0.1020 | 14 | 100% | 34.0% | 99 | yes |
| 5 | spread cap up | 0.1051 | 14 | 100% | 33.2% | 104 | yes |
| 6 | legs per game down | 0.1074 | 14 | 100% | 39.0% | 98 | yes |
| 7 | legs per game up | 0.1043 | 14 | 100% | 29.5% | 101 | yes |
| 8 | one prop per player off | 0.1043 | 14 | 100% | 33.5% | 101 | yes |

**Lotto** (the per-sport and cross-sport scopes together)

| Set | Change | Cost | Days | >1¢ | Measured | n | Qualifies |
|---|---|---|---|---|---|---|---|
| 0 | nothing (P2.1) | 0.1501 | 13 | 100% | 56.4% | 96 | yes |
| 1 | band floor down | 0.1471 | 13 | 100% | 54.0% | 109 | yes |
| 2 | band floor up | 0.1815 | 11 | 100% | 69.6% | 78 | **no** |
| 3 | band top down | 0.1555 | 13 | 100% | 53.9% | 106 | yes |
| 4 | spread cap down | 0.1501 | 12 | 100% | 59.8% | 92 | yes |
| 5 | spread cap up | 0.1501 | 13 | 100% | 56.8% | 96 | yes |
| 6 | legs per game down | 0.1522 | 12 | 100% | 54.8% | 91 | yes |
| 7 | legs per game up | 0.1496 | 13 | 100% | 55.8% | 96 | yes |
| 8 | one prop per player off | 0.1439 | 13 | 100% | 58.2% | 96 | yes |

### 11.4 The decision

| Tier | Set 0 | Cheapest qualifying set | Its lead | Rule that decided | Winner | P2.1 |
|---|---|---|---|---|---|---|
| Safer | 0.0685 | set 1, 0.0638 | 0.47 pt | within 1 pt of a qualifying set 0: set 0 stays | 0 | **stays** |
| Mid | 0.1063 | set 4, 0.1020 | 0.43 pt | within 1 pt: set 0 stays | 0 | **stays** |
| Lotto | 0.1501 | set 8, 0.1439 | 0.62 pt | within 1 pt: set 0 stays | 0 | **stays** |

The measured-share tie-break was never reached.

### 11.5 The finding (owner, 2026-12-03)

**Cost over fair grows with the number of legs:**

| Tier | Cost over fair |
|---|---|
| Safer | ~6.9% |
| Mid | ~10.6% |
| Lotto | ~15% |

**No grid set moved any tier's median by more than a point.** Within the
grid M5 tested, the rule's parameters are not where the cost lives. The
cost sits in the per-leg price over fair, compounded across legs.

This is a price measurement against consensus p. It is not a result about
outcomes or profit (CLAUDE.md §8). No outcome was read.
