# Valemont Command — Master Plan

Oct 7, 2026 · @Terrell Sims · **Updated Nov 4, 2026: Chat 5 (the Arsenal) closed**

## Build status

| Chat | Status | Closed |
| --- | --- | --- |
| Chat 1 — Foundation | **Done.** All four phases green, both monitoring drills passed | Oct 8, 2026 |
| Chat 2 — Command core | **Done.** All five phases live; first scheduled Morning Brief pushed at 09:45 | Oct 11, 2026 |
| Chat 3 — Learning engine, Home feed, Sports News | **Done.** Phases 1–3 green; carried items in §6 | Oct 13, 2026 |
| Chat 4 — Tech Hub and Screening Room | Phases 1–2 green; Phases 3–4 open on their readings (§6) | — |
| Chat 5 — The Arsenal | **Done.** Phases 1–3 closed; verifier work stopped by the owner; carried items in §6 | Nov 4, 2026 |
| Chat 7 — Sports data layer and Game Day | **In progress**: Phase 1 GREEN 2026-11-04 (owner); Phase 2 GREEN 2026-11-05 (owner); Phase 3 merged and deployed 2026-11-05 (#88), db/069 (#89), owner's phone checks pending (§6) | — |
| Chats 6, 8–13 | Not started | — |

What changed from this plan during Chats 1 and 2 is recorded where it applies, marked **(as built)**. The repo's `CLAUDE.md` Current State holds the full detail: commits, test counts, drill timelines.

## Read first: six calls that shape everything

Verdict: build Valemont Command inside the existing valemont-agents repo, on free tiers except the Claude API (and Railway Hobby once the worker outgrows the free plan), and point the Betting pillar at a market-consensus engine instead of the old Kalshi models. The reasons follow.

**1. Your own repo already proved the Kalshi models don't beat Kalshi.** This is the most important finding of the audit. The `nfl_ml` walk-forward fit found no signal: its biggest possible adjustment was about 1.6¢ against the 3.1–4.3¢ a bet needs to clear fees. Both pre-registered props strategies failed their holdout, and by your own rule props stopped. Three outside builders measured the same thing and lost. Building the parlay generator on those models would print confident edges that don't exist.

**2. So the sharpest engine is market consensus, not a homemade model.** Each leg's probability starts from de-vigged sportsbook lines blended with the Kalshi mid. Edge = consensus probability − Kalshi price − Kalshi fee. That covers every sport Kalshi lists on day one, because any sport with sportsbook lines gets a number. Sport-specific models plug in later only after they pass a pre-registered holdout, the same discipline the repo already enforces. This is what practitioners running Kalshi bots actually do.

**3. Kalshi combos are quoted, not calculated.** There is no published leg cap. Each combo is priced live by market makers through a Request for Quote, eligibility turns on near game time, and coverage is mostly NFL and NBA. The generator therefore shows three prices per parlay: our correlated fair price, the naive product of leg prices, and a flag for whether every leg is combo-eligible. You pull the real quote in the Kalshi app. Ineligible slips are labeled "build manually."

**4. Kalshi needs no API keys to build any of this.** Market data is public and unauthenticated; the repo's client already reads it that way. Account verification only matters when you trade, and API keys only when you want quotes or orders pulled into the dashboard. Alabama has no state regulator action against Kalshi, but private class actions are pending there, so access risk sits in the risk register.

**5. The repo's "no real money, ever" rule must be amended before Chat 1.** CLAUDE.md §1 forbids any live execution. Your brief requires a paper/live switch on both bots. The amendment: paper by default; live only by an explicit owner flip per bot, with separate keys, hard limits and a kill switch. Kalshi bets and FOMO trades stay manual execution. **(as built)** Amended in Chat 1 Phase 1: only the core crypto bot on Alpaca is eligible for automated live execution; no key with withdrawal or transfer permission is ever stored.

**6. Crypto venues.** Core bot runs on **Alpaca**: identical paper and live APIs, crypto paper trading open in every state, keys already stubbed in `.env.example`. Memecoin bot uses **FOMO** for execution, but FOMO has no official API. So the bot paper-trades on DexScreener and Jupiter prices, and in live mode it pushes you the call to execute in FOMO, then logs your fill.

## 1. Repo decision

Build on `valemont-agents` and turn it into a monorepo: `apps/web` (Next.js) and `workers/` (the existing Python). Don't start over. The repo is about 16,700 lines of Python with an immutable commitment ledger, Kalshi fee math, CLV tracking, a pre-registration system, a Railway deployment that's already proven, and a 360-test invariant suite. That is the hardest part of a betting and trading track record, and it's already done right.

| Existing piece | Decision | Why |
| --- | --- | --- |
| `core/` (ledger, BaseAgent loop, orchestrator) | Keep as-is | Commit-before-outcome ledger becomes the backbone for bets, bot trades and 15-min BTC calls |
| `venues/kalshi/` (read-only client, fees, edge gate) | Keep, extend | Add combo/multivariate reads, sport discovery across all series, optional authenticated RFQ later |
| `db/001–017` migrations | Keep, continue numbering at 018 | Paper/live separation and immutability triggers already exist for ledger tables |
| `sports/nfl/` models | Keep as research only | Failed holdout; kept registered as forward tests, not used for picks |
| `adapters/crypto.py` | Replace strategy, keep plumbing | Mechanical placeholder rule; core bot gets a real strategy on Alpaca |
| `adapters/prizepicks.py` | Fold into Manual Slip Entry | No public PrizePicks API; screenshot parsing replaces the fragile fetch |
| `adapters/equities.py` | Retire | Not in the brief |
| `chief_of_staff` (planned) | Becomes the data layer behind Wags and the Morning Brief | Read-only reporter, which is exactly what Wags needs |
| `tests/`, `tests_live/` | Keep and extend to every new worker | They already caught two silent data-loss bugs |
| `dashboard/` (empty) | Replaced by `apps/web` | Nothing to carry |

**Two architecture rules in CLAUDE.md change.** First, the "dashboard never reads Supabase directly" rule: the Next.js app now reads Supabase server-side with your login, through read-only policies over the ledger. Workers stay the only writers to ledger tables. Second, database inspection.

**(as built)** The Supabase MCP is **not used in this repo at all**. The MCP connected in Cursor belongs to a different Supabase account. Instead, every inspection goes through `workers/scripts/db_inspect.py`, which connects only as the `valemont_readonly` role (db/018): SELECT on every table, no write grant anywhere, enforced by the database and covered by a live test. Migrations stay paste-by-hand. The repo is now laid out as `apps/web`, `workers/`, `db/`, `docs/`, with the Railway image built from `workers/` only.

## 2. Architecture

Vercel shows it, Railway runs it, Supabase remembers it. Your phone never calls an outside API directly, and nothing long-running lives on Vercel.

```mermaid
flowchart TB
  P["Phone + desktop<br/>Installed PWA, your login only"] -->|HTTPS| V["Vercel: Next.js app<br/>Pages, API routes, Wags chat stream<br/>Reads data and queues jobs"]
  V -->|reads + writes app data| S[("Supabase<br/>Postgres + pgvector, Auth, Storage<br/>Job queue, Realtime, embeddings")]
  V --> C["Claude API<br/>Haiku: summaries<br/>Sonnet: Wags, Brief<br/>Vision: slips, fits"]
  subgraph R["Railway: one Python worker service, always on"]
    I["Ingest"]; B["Betting"]; BO["Bots"]; AI["AI jobs"]; O["Ops: scheduler, health, push"]
  end
  R -->|write ledger, poll queue| S
  R -->|AI jobs| C
  R -.->|Web Push alerts| P
  X["Outside data<br/>Sports: Kalshi, ESPN, The Odds API<br/>Crypto: Alpaca, Coinbase, Deribit, DexScreener, Jupiter, RugCheck, GoPlus<br/>Culture/news: RSS, HN, GitHub, TMDB, Pinterest, Unsplash, Pexels"] -->|pulled by workers| R
  W["Watchdog<br/>cron-job.org → Vercel /api/watchdog<br/>healthchecks.io dead-man's switch"] -.->|checks heartbeat| S
  W -.->|"Worker down" push| P
```

- **Reads:** pages are server components that read Supabase with your session. API routes handle writes (reactions, goals, slips, uploads) and drop heavy work into the `job_queue` table.
- **Work:** the Railway worker runs the repo's existing APScheduler loop, polls the queue every few seconds, and writes results back to Supabase.
- **Live screens:** Live Bet Tracker, Game Day and BTC 15-min subscribe to Supabase Realtime, so the phone updates without refreshing.
- **Wags:** chat streams from a Vercel route that calls Claude with the latest cross-pillar context snapshot plus the page you opened it from.
- **Alerts:** the worker sends Web Push straight to your devices; no third-party notification service.
- **Monitoring (as built), three layers:** the worker's own health monitor (job failures and stale jobs); an external watchdog (cron-job.org calls a token-protected Vercel route every 5 minutes, which pushes "Worker down" if the heartbeat is over 5 minutes stale); and healthchecks.io, which alerts by email if the watchdog itself stops calling.

## 3. Data model

One Supabase Postgres database, `public` schema, migrations continuing at `db/018`. The existing ledger tables stay the single source of truth for anything that wins or loses: generated parlays, played slips, bot trades and 15-minute BTC calls are all `commitments` with `legs` and `resolutions`. Everything else is ordinary app data.

**(as built) Migration numbering.** Applied: `db/001`–`012` and `db/014`–`020`. `db/013` (production roster, go-live) is deliberately unpasted. Chat 1 used: `018` read-only inspection role, `019` push tables, `020` shared tables plus ledger read policies, the TRUNCATE guard and grant lockdown. **Since then (from `migration_log`, 2026-10-12):** `db/021`–`041` are all applied: `040` venture taglines at 05:36:53 UTC and `041` the film/TV seed split at 21:59:10 UTC, both on Oct 12; `042` Sports News at 20:26:05 UTC on Oct 13 (second paste; the first failed in its self-test and applied nothing); `043` drop rules and the cross-in cap at 21:53:59 UTC on Oct 13; `044` broadcaster and league entities at 22:27:30 UTC on Oct 13; `045` the Tech Hub pillar at 02:32:51 UTC on Oct 14 (second paste; the first failed on the test source's slug and applied nothing). The per-file record is CLAUDE.md, Current State, "Migrations". `046` official tech decay and push eligibility at 02:57:59 UTC on Oct 14; `047` hid the 579 stories stored from late items at 04:45:18 UTC on Oct 14; `048` feed dates (undated items never push, the lead precision for the web, the backfill window) at 06:04:04 UTC on Oct 14; `049` GitHub repos (repos, append-only snapshots and surfacings, the cap and resurface rule by trigger) at 21:07:08 UTC on Oct 14; `050` the resurface rule's measured baseline at 21:12:56 UTC on Oct 14. `051` the Screening Room (the screening pillar, titles, title_trailers, append-only watch_status) at 01:35:19 UTC on Oct 15; `052` v_watch_current select-only at 01:49:29 UTC on Oct 15; `053` Screening Room recommendations at 19:36:32 UTC on Oct 15 (third paste; the first two failed in their own self-test fixtures and applied nothing). `054` the Arsenal (Chat 5 Phase 1: refs, words, drops, reactions, pool runs, the drop guard, the picker, the 27 seeds) at 04:36:56 UTC on Oct 16 (second paste; the first failed on a seed INSERT with 12 values for 14 columns and applied nothing). `055` the Arsenal's rooms in the picker, word seeds, one recorded re-verification, holds and item 11's two writes at 20:31:30 UTC on Oct 16 (second paste; the first failed when section 2's UPDATE fired a guard reading a table created later, and applied nothing). `056` Arsenal hold releases (append-only, once per hold), `v_arsenal_active_holds` and the picker on active holds at 21:07:36 UTC on Oct 16; holds 9–11 released after it. `057` Chat 5 fixes (the freeze trigger leaves the generated `youtube_key` out, so the prune clears trailer items again; append-only `arsenal_outcome_checks` with the picker gated on a check, the 26-ref backfill; append-only `egress_samples` and `v_egress_days`) at 20:23:21 UTC on Oct 20 (first paste). `058` the feed review (append-only `summary_rejections`; `would_join` in `feed_similarity_log.kind`) at 21:37:26 UTC on Oct 20. `059` the Arsenal Phase 2 (Arm Me cards with status `arm`, append-only `arm_requests`, `arsenal_saves` and its verify-on-save queue, the quiz tables, saves in the weights, the Monday quiz line) at 19:52:26 UTC on Oct 21 (second paste; the first failed on a bare `CASE` inside a plpgsql `IF` and applied nothing). `060` `job_health.interval_changed_at` (a job's staleness restarts when its interval changes) at 22:42:06 UTC on Nov 2 (first paste). `061` `feed_prune_runs` (append-only: the nightly prune's per-table deletes with cascades and the protected stories it held back) and `arsenal_pool_runs.quotas` (a submitted run's target references per category) at 19:28:35 UTC on Nov 3 (first paste). `062` the Screening Room hook (`arsenal_title_hooks`, one per title ever; `arsenal_title_hook_reruns`; the `watch_status` finish trigger; `origin_kind` `title_hook`) at 20:48:02 UTC on Nov 3 (second paste: the first failed in its own self-test, a same-statement snapshot read, and applied nothing). `063` the one re-verification widened to seeds and Arm Me cards (`arsenal_reverify_ref` and the refs guard) at 06:21:01 UTC on Nov 4 (first paste). `064` `arsenal_pool_runs.refusals` (a collected pool run's refusals by category and reason) at 08:04:57 UTC on Nov 4 (first paste). `065` the sports data layer (`sports_leagues`, 14 leagues; `sports_events`, UNIQUE league + espn_id; `add_test_sports_event`; provider `sports_today`, not a brief section; Chat 7 Phase 1) at 19:30:12 UTC on Nov 4 (first paste). `066` the Kalshi mapping (the registry's Kalshi series, match method and `days_ahead`; `sports_team_aliases`, 91 code exceptions; `sports_events` link columns and `neutral_site`; one Kalshi event per game, match or bout; the no-relink guard; the append-only `sports_event_relinks` log behind the hand-only `sports_event_relink`; Chat 7 Phase 2) at 04:10:29 UTC on Nov 5 (first paste); `db/067` the cfb alias `IU → IND` (the Nov 5 alias sweep's one finding) at 20:22:22 UTC on Nov 5 (first paste); `db/068` Game Day (read functions `gameday_slate`, `gameday_live`, `gameday_event`, `gameday_brief`; `ctx_sports_today` extended; provider `sports_brief`, a brief section; two marker-gated test helpers; Chat 7 Phase 3) at 21:25:58 UTC on Nov 5 (first paste); `db/069` `e2e_marker_ok` fails closed and the Brief's NFL-first-any-night order (Chat 7 Phase 3 follow-up) at 22:05:16 UTC on Nov 5 (first paste); `db/070` the Brief's slate order (a national NBA game always gets a line; NFL, tier, then start time) at 17:44:00 UTC on Nov 6 (first paste); `db/071` the Kalshi board (`kalshi_series_board`, `kalshi_board_events` with the per-event combo leg limit, a narrow `kalshi_board`; `v_kalshi_board`; worker-only writers and the start + 6 h prune; the page's readers; provider `kalshi_board`, not a brief section; Chat 8 Phase 1) at 20:37:04 UTC on Nov 6 (first paste); `db/072` scalar markets on the board (`kalshi_board.payout` binary | scalar, variant ladder | escalator, the scalar shape CHECK; the writer, view, readers, ctx and test helper; Chat 8 Phase 1 fixes, PR #100) at 21:39:56 UTC on Nov 7 (first paste); `db/073` the consensus engine (`odds_api_calls`, `book_lines` with its collapse prune, `leg_consensus`, `kalshi_taker_fee`, `consensus_leg`, `leg_consensus_for`, `v_leg_consensus`, `kalshi_board_events.mutually_exclusive`, `q` on `kalshi_board_game`, provider `consensus`; Chat 8 Phase 2) at 22:47:33 UTC on Nov 9 (first paste); `db/074` stale prices never claim edge (Kalshi > 20 min, books > 12 h), the packed `q`, the account's own credit count (`odds_api_usage().used`) at 01:17:07 UTC on Nov 10 (first paste); `db/075` a market may carry its event's own ticker (`kalshi_board_under_event` widened; the KXPGAPLAYOFF single-market event, PR #109) at 21:20:24 UTC on Nov 10 (first paste); `db/076` combo pricing (`kalshi_board.team`; `combo_requests`, always queued, one `price_combo` job each, settled once; `combo_quotes`, one per answered request, never changed; `combo_prune`; Chat 8 Phase 3) at 20:53:44 UTC on Nov 11 (first paste); `db/077` the combo rate limit (20 in 10 minutes), `kalshi_board_game(…, p_tickers)` and `ctx_combos` (Chat 8 Phase 3) at 21:42:07 UTC on Nov 11 (first paste). `db/078` the four-method edge test (the espn tier never claims; Chat 8 Phase 3.5) at 22:09:26 UTC on Nov 14; `db/079` the game page's per-tab readers (Phase 3.5, Workstream B) at 22:36:41 UTC on Nov 14; `db/080` `leg_consensus_for` pricing only span rows a second and third time (db/078 had made every consensus read ~2.9x slower) at 22:57:58 UTC on Nov 14. `db/082` the board's cards (`kalshi_board_cards`: each game's moneyline prices and a claimed-edge flag from span rows only; `leg_span_claims`; the e2e board with two span rows; Phase 3.5, Workstream B, PR #125) at 21:57:45 UTC on Nov 15 (first paste). `db/083` the board's cards as the approved mock draws them (teams, logos and colours from the linked ESPN game, each side's consensus p, the main spread and total; `leg_span_claims` inlined; PR #125) at 23:05:00 UTC on Nov 15 (first paste). `db/081` (`ctx_consensus` prices only markets with an outside line; the Wags refusals, PR #123) at 18:54:11 UTC on Nov 18 (first paste). `db/084` M5's board snapshots (`research_board_snapshots`, `_snapshot_events`, `_snapshot_legs`, `research_board_eligibility`; `research_board_snapshot_take`, worker-only, copied inside Postgres, a real slot once, 28 then it refuses; `_prune`; owner read-only; Chat 8 Phase 3.5, M5 option B) at 19:15:39 UTC on Nov 19 (first paste). `db/085` the parlay pre-registration's stamp (`docs/preregistration_parlays.md` v1, §0–§10, one row each) and the three parlay agents, disabled (Chat 8 Phase 4.1) at 19:46:09 UTC on Nov 19 (first paste). `db/086` the parlay pre-registration's version 2 stamp (§0, §1, §3, §4, §7: the ask ÷ raw fresh mid order, the per-tier price windows, rule version P2; `d34a8e8`; Chat 8 Phase 4.3) at 20:01:01 UTC on Nov 20 (first paste). `db/087` enables the three parlay agents (rows only; `nfl_ml` and `_kalshi_probe` stay off, `db/013` unpasted; Chat 8 Phase 4.4, PR #137) at 00:47:28 UTC on Nov 21 (first paste). `db/088` More like…'s stored searches (`screening_vibe_searches`, append-only; the Screening Room, docs/screening.md §8) at 02:30:34 UTC on Nov 22 (first paste). `db/089` off the shelf (`watch_status` `none`; `v_watch_current` and `v_title_state.shelf` leave a latest none out; the Screening Room as Letterboxd, docs/screening.md §9) at 03:38:30 UTC on Nov 22 (first paste). `db/090` the parlays pre-registration v2.1 stamp (rule version P2.1: §0, §3, §4, §5, §6; rows only) at 20:15:20 UTC on Nov 24 (first paste). `db/091` the Parlays page (`parlay_leg_display`, write-once; `parlay_hit_pushes`, append-only; readers `parlay_day`, `parlay_ticket`, `parlay_record`; providers `parlays` and `parlays_brief`; the `_e2e_parlays` agent; Chat 8 Phase 4.5) at 03:10:59 UTC on Nov 25 (first paste). `db/092` the Parlays day menu (`parlay_days`, read only: each Chicago day's ticket counts, open, hit and missed) at 18:32:08 UTC on Nov 25 (first paste). `db/093` the Props tab's reader (`kalshi_singles`, read only: one sport's singles by price tier, each side priced as `leg_consensus_for` prices it) at 19:19:26 UTC on Nov 25 (first paste). `db/094` "bet $X to win $Y" (`payout_requests` and `payout_answers`, the worker's build_payout job; E1) at 20:41:51 UTC on Nov 25 (first paste). `db/095` the Kalshi game ticker on unlinked parlay legs (`parlay_day`; the Parlays page's Kalshi live count) at 21:06:10 UTC on Nov 25 (first paste). `db/096` Fit Lab Phase 6.1 (size profiles, the Shortcut inbox, the vision service's results; the dashboard-made `fitlab` bucket asserted, not created) at 01:13:21 UTC on Dec 1 (second paste; the first refused cleanly: the storage policy was not yet saved). `db/097` Fit Lab 6.1b, uploading screenshots in the app (`inbox_items.source`, `inbox_upload()`; the dashboard's upload policy asserted) at 06:25:13 UTC on Dec 1 (first paste). `db/098` Fit Lab 6.2, pieces and the Rack (`pieces`, `piece_images`, `piece_snapshots`, `piece_save()`; the dashboard's pieces policy asserted) at 06:54:37 UTC on Dec 1 (first paste). `db/099` Fit Lab 6.3 and 6.4, the board, Fits and the finder (`fits`, `fit_versions`, `piece_cutouts`, `serp_calls`, `finder_searches`, `fit_save()`; storage policies asserted, none new) at 07:22:20 UTC on Dec 1 (first paste). `db/100` Fit Lab 6.5, Style DNA, builds and colour checks (`style_ref_marks`, `style_dna`, `fit_builds`, `fit_build_choices`, `colour_checks`; the debounced, capped Style DNA queue; `ctx_fitlab` replaced) at 18:57:04 UTC on Dec 1 (first paste). `db/101` Fit Lab Spaces & Gear (`things`, `thing_images`, `thing_snapshots`, `thing_save()`) and screenshots for a piece already on the Rack (`piece_uploads`, `piece_attach_upload()`, `piece_add_from_upload()`) at 23:37:17 UTC on Dec 1 (first paste). `db/102` M5's drop (checks the export manifest, drops the four `research_board_*` tables and three functions, retires `board_snapshot`) at 18:01:47 UTC on Dec 3 (first paste). `db/103` the feed's late Google News decode (`content_items.redecode_attempts`, `redecoded_at`, the freeze exception) and `monitor_alerts` at 18:02:57 UTC on Dec 3 (first paste). `db/104` Kalshi combo links (`kalshi_combo_links`, `kalshi_signed_calls`, `parlay_placements`; opening a parlay ticket on Kalshi) at 21:47:40 UTC on Dec 3 (first paste). `db/105` one signed Kalshi call per combo link (a unique index on `kalshi_signed_calls (link_id)`) at 22:13:03 UTC on Dec 3 (first paste). `db/106` Get Kalshi link on a Bet $X to win $Y ticket (`kalshi_combo_links` gains `payout_request_id`, `payout_ticket`, `legs`) at 19:39:09 UTC on Dec 4 (first paste). `db/107` a fit compared with its Inspo (`fits.inspo_extraction_id`; `fit_save` gains `p_inspo`) at 01:00:27 UTC on Dec 5 (first paste). `db/108` `book_lines_prune` in one pass (the consensus job's timeout since Dec 6) at 20:50:03 UTC on Dec 19 (first paste). `db/109` the NFL props archive's weeks 1–5 dropped from Postgres after their export to Storage at 20:06:43 UTC on Dec 28 (first paste). `db/110` My Bets, the owner's real Kalshi bets (Dec 28). `db/111` the My Bets redesign (`my_bet_legs`, `my_bets_home`, `my_bet_detail`) at 23:02:15 UTC on Dec 28 (first paste). `db/112` My Bets, live (`my_bet_now`, `my_bet_line`, `my_bet_moments`) at 00:09:00 UTC on Dec 29 (first paste). `db/113` cash-out alerts (`my_bet_alerts`, `my_bet_alert_settings`) at 04:09:17 UTC on Dec 29 (first paste). **`db/114` (daily and counting goals) at 00:06:48 UTC on Dec 30 (first paste). `db/115` (faster feed and recommendation reads) at 04:04:30 UTC on Dec 30 (first paste). Next new file: `db/116`.**

**Paper vs live, from day one.** Every money table carries `mode text not null check (mode in ('paper','live'))` with default `'paper'`, alongside the existing `is_test`. Capital Tracker, model stats and bot stats always group by `mode`, so live money never mixes with paper numbers and flipping a bot to live needs no schema change. **(as built)** `commitments` gained `mode` (default `'paper'`) and `origin` (default `'agent'`) in db/020; every existing row reads paper/agent.

**Row-level security.** App tables: RLS on, one policy `owner_id = auth.uid()` for select/insert/update/delete. Ledger tables: RLS on, a select-only policy for your user, no write policies. Workers write through the Postgres connection string, which bypasses RLS, so the frontend can read the ledger but can never edit a commitment. The immutability triggers from db/001–015 stay.

**(as built) Security additions in db/020:**
- `is_owner()` reads the single `app_settings` row, so no UUID is hard-coded in any policy.
- A TRUNCATE guard on all 19 append-only tables (row triggers never fire on TRUNCATE, so this was an open hole for every role, the worker included).
- `anon` holds no privilege on any public table, current or future; the signed-in role holds no write privilege on any ledger or archive table.
- Pattern for every new app table: RLS on, policies `TO authenticated` using `owner_id = auth.uid()`, anon revoked.

**Free-tier budget (500 MB).** Embeddings use 384 dimensions (about 1.5 KB per item). Unreacted news older than 90 days is pruned nightly; anything you reacted to is kept. **Amended 2026-11-02 (owner): unreacted kept stories go at 21 days.** That takes effect when PR #65 (`feed-retention-21d`) merges; it was 90 until then. Protected stories are never pruned: any reaction, move proposal, free-credits push, repo surfacing, or a title's trailer. The database was 223 MB on Nov 2, growing ~6.8 MB a day. Lookbook uploads are compressed to WebP in Storage (1 GB); Pinterest pins store URLs only. A nightly job logs table sizes and pushes an alert at 400 MB. **(as built)** The `db_size` system job runs daily at 03:00 Chicago and at every boot; it pushes once at 400 MB and once at 450 MB. Database size on Oct 8: about 15 MB.

**Open design question (not urgent):** `kalshi_candles` is immutable and TRUNCATE-proof, so the "retention window" below can't be a plain delete. When storage gets tight, it needs a deliberate design (archive and drop by partition, or a pre-registered exception), never a weakened guard.

### Existing tables carried over

| Table | Role in Valemont Command |
| --- | --- |
| `agents`, `runs`, `events` | Every bot, generator and job is an agent; `events` feeds the activity stream |
| `commitments`, `legs`, `resolutions` | Parlays, played slips, bot trades, BTC 15-min calls. Gains `mode` and `origin` columns |
| `selections`, `commitment_factors`, `closing_snapshots` | Per-leg reasoning and CLV, already built |
| `resolution_attempts` | Void-rate health metric per agent |
| `kalshi_markets`, `kalshi_candles`, `kalshi_trades`, `kalshi_settlements` | Market archive; candles get a retention window to protect the 500 MB cap |
| `model_versions`, `preregistrations` | Any future sport model must pass through these before it's used for picks |
| `briefs` | Morning Brief storage |

### New tables

Rows marked **built** exist as of Chat 1.

| Domain | Table | Key columns |
| --- | --- | --- |
| Shared | `app_settings` **built** | owner\_id, timezone, notification prefs, seed interests (jsonb); exactly one row |
| Shared | `push_subscriptions` **built** | endpoint, p256dh, auth, device\_label, active, last\_success\_at |
| Shared | `notifications` **built** | kind, title, body, deep\_link, sent\_at, status, error |
| Shared | `job_health` **built** | job, expected\_interval\_s, last\_ok\_at, last\_error, consecutive\_failures, alert\_state |
| Shared | `ai_usage` **built** | purpose, model, tokens\_in, tokens\_out, cache tokens, batch, cost\_usd, critical, created\_at (append-only) |
| Shared | `job_queue` **built** | kind, payload, status, attempts, run\_after, locked\_at, last\_error |
| Learning engine | `sources` | pillar, name, kind (rss / github / api; Reddit dropped, §4), url, weight, active |
| Learning engine | `content_items` | pillar, source\_id, external\_id, url, title, ai\_summary, published\_at, tags\[\], embedding vector(384); unique (source\_id, external\_id) |
| Learning engine | `reactions` | item\_id, reaction (love / neutral / not\_interested), created\_at |
| Learning engine | `interest_profiles` | pillar, profile\_vector, topic\_weights, source\_weights, updated\_at |
| Home | `goals` | title, horizon (weekly / long\_term), week\_start, status, carried\_from, completed\_at |
| Home | `calendar_cache` | event\_id, starts\_at, title (refreshed each morning) |
| Wags | `wags_threads` | title, origin\_page, created\_at |
| Wags | `wags_messages` | thread\_id, role, content, context\_refs (jsonb) |
| Wags | `context_snapshots` | built\_at, payload (jsonb summary of every pillar) |
| Ventures | `ventures` | name, stage, status, next\_action, blockers, archived\_at |
| Ventures | `venture_dates` | venture\_id, label, due\_on |
| Ventures | `venture_log` | venture\_id, entry, created\_at |
| Capital | `bankroll_entries` | mode, kind (deposit / withdrawal / adjustment), amount, note |
| Capital | `crypto_holdings` | mode, asset, qty, cost\_basis |
| Capital | `capital_snapshots` | date, mode, source, value (written nightly; history chart reads this) |
| Arsenal | `arsenal_refs` | category, title, origin, meaning, deploy\_line, room, source\_title\_id |
| Arsenal | `arsenal_drops` | date, ref\_ids\[\], power\_word, power\_word\_deploy\_line |
| Arsenal | `arsenal_saved` | ref\_id, saved\_at |
| Arsenal | `arsenal_quiz_attempts` | week\_start, ref\_id, correct |
| Screening | `titles` | tmdb\_id, kind (movie / tv), name, release\_date, providers (jsonb), trailer\_key, content\_item\_id |
| Screening | `watch_status` | title\_id, status (want / watching / finished), finished\_at |
| Lookbook | `lookbook_items` | origin (pinterest / upload / discovery), external\_id, image\_url, storage\_path, board, ai\_tags (jsonb), colors\[\], embedding |
| Lookbook | `lookbook_categories`, `lookbook_item_categories` | name, sort; item\_id, category\_id |
| Lookbook | `style_dna` | summary, palette, suggestions (jsonb), built\_at |
| Lookbook | `oauth_tokens` | provider, access\_token, refresh\_token, expires\_at (encrypted with pgsodium or app-side) |
| Tech Hub | `repos` | full\_name, stars, stars\_7d, topics\[\], why\_it\_matters, content\_item\_id |
| Sports | `sports_events` | league, espn\_id, kalshi\_event\_ticker, starts\_at, home, away, broadcast, status, score (jsonb) |
| Betting | `slips` | commitment\_id, origin (generated / analyzed / manual), venue, tier, stake, payout, mode |
| Betting | `slip_uploads` | storage\_path, parsed (jsonb), confirmed\_at, slip\_id |
| Betting | `leg_live_state` | leg\_id, current\_value, line, period, live\_prob, status (hit / on\_pace / danger / dead), updated\_at (latest row only) |
| Crypto | `bots` | kind (core / meme / btc15), mode, enabled, risk\_limits (jsonb), last\_heartbeat |
| Crypto | `bot_learnings` | bot\_id, insight, evidence (jsonb), created\_at |
| Crypto | `equity_snapshots` | bot\_id, mode, ts, equity |
| Crypto | `token_screens` | chain, mint, liquidity\_usd, rug\_flags (jsonb), passed, screened\_at |
| Crypto | `accumulation_signals` | asset, date, call (accumulate / hold / wait), reasoning, metrics (jsonb) |
| Crypto | `btc15_positions` | commitment\_id, entered\_price, entered\_at, exited\_price, exited\_at |

`job_queue` carries work the app hands to Railway: slip parsing, Arm Me requests, Lookbook tagging, on-demand parlay runs. **(as built)** The worker claims jobs with `FOR UPDATE SKIP LOCKED` every 10 seconds, retries with backoff, and fails a job after 5 attempts. Only a `noop` handler exists so far; each pillar adds its own.

Views the app reads: `v_model_performance` (hit rate, ROI net of fees and CLV by tier, sport, mode), `v_capital_today` (totals and breakdown by source and mode), `v_open_exposure` (every open leg by game, never summed across agents).

## 4. API and services inventory

**(as built) Expected spend is about $5–25/month:** Railway Hobby from Nov 5 (funded by the owner; the "Oct 13" once written here was wrong, corrected Oct 20) ($5 a month including $5 of usage; the feed took the worker from about 40 MB to about 130 MB at rest, past the Free plan's $1 credit) and the Claude API (starting with $5 prepaid and a **$20 monthly cap**, owner decision Oct 9; it was $10). Everything else runs on free tiers. Original estimate, for when the full build is running: about **$40–60/month**, with Railway Hobby (about $7–10) and the Claude API (about $30–50). The Claude API has no free tier, and a Claude Pro subscription doesn't cover API usage.

**How the Claude estimate is built.** **Re-sized Oct 14 (owner): about 1,300 stories a day is the new normal**, measured on production: kept new stories 941 (Oct 11), 1,289 (Oct 12), 1,265 (Oct 13), about 1,550 items a day, summarized by direct Haiku calls of about 7 stories each (483 calls for 3,303 stories in 72 h). Measured cost: `feed_summarize` $0.18 on Oct 13 (307 calls, including a backlog), so about $3–6 a month for summaries; month-to-date AI spend on Oct 14 was $0.47 of the $20 cap. Detail: `docs/feed_ranking.md`, "Daily volume". The original assumption was about 300 summaries a day on the Haiku tier through the Batch API (about $5), Wags at about 20 messages a day on Sonnet 5.5 with prompt caching (about $14), and the Morning Brief, Arsenal, slip parsing, Lookbook tagging and bot reasoning together at about $15. Every call is logged to `ai_usage`, and a budget guard downgrades non-critical calls to Haiku if the month runs hot. **(as built)** The guard lives in `workers/core/ai.py`, the only file allowed to call Claude: at 80% of `AI_MONTHLY_BUDGET_USD` (code default $10; the owner set **$20**, Oct 9) non-critical calls downgrade to the cheapest model; at 100% they're refused; one push per threshold per month. The web side gets a TypeScript twin in Chat 2, reading the same table.

### Core platform

| Service | Used for | Tier and limits | $/mo | Account or key | Fallback |
| --- | --- | --- | --- | --- | --- |
| Vercel | Next.js app, API routes, watchdog route | Hobby, free (personal use). **Live at `valemont-command.vercel.app`**; builds only when `apps/web` changes | 0 | Vercel account linked to GitHub; env: Supabase URL, publishable key, `OWNER_USER_ID`, VAPID keys, `SUPABASE_SECRET_KEY` (watchdog only), `WATCHDOG_TOKEN`, `WATCHDOG_PING_URL` | Cloudflare Pages |
| Supabase | Postgres, Auth, Storage, pgvector, Edge Functions | Free: 500 MB DB, 1 GB storage, pauses after 7 idle days (the heartbeat prevents it) | 0 | Existing project; publishable key (browser), a dedicated `vercel-watchdog` secret key (server, one route), Session pooler URL, read-only role URL | Pro at $25 if the cap is hit |
| Railway | All Python workers and the scheduler | **Hobby, funded 2026-11-05 (owner): the plan page reads Hobby**; the weekly Free-credit check is retired. History: **Corrected Oct 20 (owner): the account stayed on the trial; the Oct 13 "Hobby" entry was wrong.** The trial ended and removed the worker at about 20:06 UTC Oct 19; the owner switched to **Free** ($1 credit, 0.5 GB per service) on Oct 20. The worker rests at about 141 MB (Oct 16–19), about $1.3–1.4/month of memory alone at about $10 per GB-month, past Free's $1, so left alone on Free it lapses mid-month. **Decided (owner, Oct 20): Free until the owner funds Hobby ($5/month including $5 of usage), before the credit runs out; the owner checks the usage page weekly and upgrades below $0.25 left** | 5 (Hobby, from Nov 5) | Existing account | Fly.io or Render |
| Claude API | Summaries, vision, Brief, Wags, Arsenal, reasoning | Pay as you go | Start: $5 prepaid, $20 cap (Oct 9; was $10) | Console API key with a monthly spend limit set (Chat 2) | Haiku-only mode via budget guard |
| Embeddings | Learning engine, Lookbook similarity | Supabase built-in gte-small (384-dim) in Edge Functions, free | 0 | None | sentence-transformers on Railway |
| Web Push | All push alerts | Self-hosted VAPID: `web-push` on Vercel, `pywebpush` on the worker, free. **Proven on a locked iPhone from both senders** | 0 | VAPID key pair in Vercel and Railway | Email digest |
| cron-job.org **(added)** | Calls the watchdog route every 5 minutes | Free | 0 | Account; job sends `Authorization: Bearer WATCHDOG_TOKEN` | GitHub Actions cron |
| healthchecks.io **(added)** | Dead-man's switch: emails if the watchdog stops pinging | Free Hobbyist; 5-minute period, 5-minute grace | 0 | Account; ping URL (secret) | Second cron-job.org job |

### Betting and sports

| Service | Used for | Tier and limits | $/mo | Account or key | Fallback |
| --- | --- | --- | --- | --- | --- |
| Kalshi REST and WebSocket | Markets, prices, combo-eligible events, settlement | Public and unauthenticated for reads; limits undocumented, repo already backs off on 429 | 0 | None now; RSA API key later for RFQ quotes and your portfolio | Odds aggregators that carry Kalshi prices |
| ESPN site API (unofficial) | Schedules, live box scores, broadcasts, mainline odds | Free, no key, can change without notice | 0 | None | API-Sports free tier |
| The Odds API | Sportsbook lines for consensus on props and sports ESPN lacks | Free tier about 500 credits/month (approximate, verify at signup) | 0 | API key | Paid tier about $30 if consensus needs more coverage |
| nflreadpy, nba\_api, Fast-F1, pybaseball | Player and team stats for live probability and future models | Free libraries | 0 | None | ESPN stats |

### News, culture and tech

| Service | Used for | Tier and limits | $/mo | Account or key | Fallback |
| --- | --- | --- | --- | --- | --- |
| Publisher RSS | Home feed, Sports News, crypto news | Free; Bloomberg and The Information give headline and teaser only | 0 | None | Google News RSS query per source |
| ~~Reddit API~~ **Dropped Oct 13 (owner)** | ~~r/ClaudeAI, r/OpenAI, r/LocalLLaMA~~ | Reddit closed self-service access to the public Data API on Nov 11, 2025: new OAuth tokens need approval, and practitioners report denials for personal scripts. Source: Reddit's r/redditdev announcement "Introducing the Responsible Builder Policy + new approval process for API access" (Nov 11, 2025; thread 1oug31u). **Verified by the planning chat, 2026-10-13** | 0 | None | None; Hacker News is Tech Hub's community source |
| Hacker News (Algolia) | Tech Hub | Free | 0 | None | HN Firebase API |
| GitHub REST | Trending and most-starred repos | 5,000 requests/hour with a token | 0 | Personal access token | Search sorted by recent stars |
| TMDB | Titles, release dates, trailers, where to stream | Free with attribution | 0 | API key | OMDb |
| Pinterest API v5 | Boards and pins sync | Free; trial access gives read scopes, but approval has taken weeks for many developers ([forum](https://community.pinterest.biz/t/update-developer-app-approvals/45527?page=4)). **Applied Oct 8 (Personal API access), trial access pending** | 0 | Business account plus developer app | Public board RSS feeds |
| Unsplash, Pexels | Lookbook discovery feed | Free: about 50 and 200 requests/hour | 0 | API keys | Each other |
| Google Calendar | Morning Brief highlights | Free | 0 | Google Cloud OAuth client | Paste an ICS link |

### Crypto

| Service | Used for | Tier and limits | $/mo | Account or key | Fallback |
| --- | --- | --- | --- | --- | --- |
| Alpaca | Core bot paper and live execution, crypto data | Paper crypto open to every account in every region ([docs](https://alpaca.markets/learn/getting-started-with-alpaca-crypto-api)) | 0 | Separate paper and live key pairs | Coinbase Advanced |
| CoinGecko Demo | Long-term prices | Free, rate-limited | 0 | Demo key | Coinbase public candles |
| Coinbase public candles, Deribit DVOL | BTC spot proxy and volatility for the 15-min model | Free | 0 | None | Kraken public API |
| DexScreener | Memecoin pairs, liquidity, volume | Free, no key | 0 | None | Birdeye free tier |
| Jupiter | Meme price quotes for realistic paper fills | Free tier | 0 | Portal key | DexScreener price |
| RugCheck, GoPlus | Rug, honeypot and mint-authority checks | Free | 0 | None or free key | Each other |
| alternative.me, CoinMetrics community | Fear and Greed, cycle metrics for accumulation signals | Free | 0 | None | blockchain.com charts API |
| FOMO | Your manual memecoin execution | No official public API ([Bitquery note](https://docs.bitquery.io/docs/blockchain/Solana/fomo-api/)) | 0 | Your app account | Jupiter auto-execution if you ever want it |

## 5. Dependency map

Nothing gets built before what it stands on: Foundation first, then the five shared engines, each arriving one chat before the first pillar that needs it.

```mermaid
flowchart TB
  A["Already built: ledger, Kalshi client, fee math, CLV, tests"] --> F["Chat 1 Foundation ✓: auth, PWA + push, scheduler + health, design tokens"]
  F --> E["Shared engines: context layer (2), learning (3), vision (6), sports data (7), consensus (8)"]
  E --> P1["Ch2 Goals, Ventures, Capital"]
  E --> P2["Ch3 Home feed, Sports News"]
  E --> P3["Ch4 Tech Hub, Screening"]
  P3 --> P4["Ch5 Arsenal"]
  E --> P5["Ch6 Lookbook"]
  E --> P6["Ch7 Game Day"]
  E --> P7["Ch8 Parlay Generator"]
  E --> P8["Ch9 Slips + Live Tracker"]
  E --> P9["Ch10 Crypto Home + Core bot"]
  E --> P10["Ch11 Memecoin bot"]
  E --> P11["Ch12 Kalshi 15-min BTC"]
  P1 & P2 & P4 & P5 & P6 & P7 & P8 & P9 & P10 & P11 --> Z["Ch13 Full Brief + Wags, E2E"]
```

The one cross-pillar link to watch is Screening Room into the Arsenal: finished shows feed Arsenal cards, which is why Screening (Chat 4) lands before the Arsenal (Chat 5).

## 6. Build sequence

Thirteen build chats after this one, each split into phases with a test you run yourself. Frameworks come first (auth, push, scheduler, context layer, Morning Brief), so every later pillar plugs into Wags and the Brief the day it ships. The first version is done only when Chat 13's end-to-end test passes with all 16 pillars live.

**Every chat follows the same contract:** read this plan and CLAUDE.md, ask questions, search GitHub, deliver phased Claude Code prompts, list keys needed, and close with all checkboxes ticked. Every new worker also registers a Wags context provider and a Morning Brief section in the same chat.

**Sequence change (owner, 2026-11-02).** The chats below keep their numbers, but they are built in this order:

1. Chat 5 (Arsenal), to its close. **Closed Nov 4, 2026.**
2. **Chat 7**: sports data layer and Game Day.
3. **Chat 8**: betting (consensus engine, Parlay Generator).
4. **Chat 9**: Slip Analyzer, Manual Entry, Live Bet Tracker. It comes right after Chat 8 because it needs the consensus engine and the bets Chat 8 generates.
5. **Chats 10–12**: crypto (Long-Term Home and Core Paper Bot, Memecoin Paper Bot, Kalshi 15-min BTC).
6. **Chat 6**: the Lookbook, which moves last, before Chat 13.

In short: 7 → 8 → 9 → 10–12 → 6 (Lookbook) → 13.

**Railway Hobby is required before Chat 8 starts** (owner). The Free plan's $1 credit is below the worker's memory cost today (Current State, "Railway"). The worker must not lapse once betting work depends on it.

**(as built) Working rules added during Chat 1, all in CLAUDE.md §6:**
- Native Windows PowerShell 5.1: no `&&`, `||`, ternaries or `??`.
- No secret values ever printed in any tool output.
- Never use another account's CLI session (Vercel, Railway, GitHub) for this repo.
- Merge PRs with a merge commit, not a squash.
- Reports back to the planning chat get filled in honestly; anything not actually checked is recorded as pending, never as passed.

### Chat 1 — Foundation ✅ Done Oct 8, 2026

**Set up in this chat (as built):** Supabase keys (publishable, plus a dedicated `vercel-watchdog` secret key), Vercel, VAPID keys, cron-job.org, healthchecks.io. **Changed from plan:** Railway stays on the free plan instead of Hobby; the Anthropic API key moves to Chat 2 (the budget guard was built and tested with stubbed calls, no spend).

1. Repo restructure and rules: `apps/web` + `workers/`, CLAUDE.md amended (§1 live-money rule, §5 frontend reads).
   - [x] Both test suites green after the move (tests 360, tests\_live 88; pre-registration hashes unchanged)
   - [x] Railway worker redeploys from the new path (root `/workers`, config `/workers/railway.json`, watch pattern `/workers/**`)
   - Also: db/014–018 pasted (ledger mutation gaps closed); read-only inspection role replaced the MCP; Railway clock offset measured for the first time (+30 ms); a canary crash bug found and fixed; database password rotated.
2. Next.js app, Supabase Auth (your login only), design tokens extracted from your inspo screenshots.
   - [x] Login works on phone and desktop; any other account is rejected (stranger account tested, then deleted)
   - [x] Tokens file drives every color, font and spacing value; no default shadcn grays (`check:tokens` and `check:contrast` in lint)
   - Design system: Night (default, River Styx / Carbon Fibre / Amber Autumn) and Day (coconut cream); Instrument Serif, Geist, Geist Mono, one pixel face for the boot screen and 404. Next.js 16, Tailwind v4, `proxy.ts`.
3. PWA shell and push: manifest, service worker (Serwist), VAPID keys, onboarding screen.
   - [x] Installed to iPhone Home Screen; test push arrives with the phone locked (from both the app and the worker)
   - Also: `@serwist/turbopack`; no signed-in page ever cached on the device; offline screen works in airplane mode.
4. Shared tables (built as db/020), consolidated worker scheduler, `job_health`, `ai_usage`, budget guard.
   - [x] A deliberately failing test job triggers a push after two misses (Drill 1: alert about 92 s after boot, then "Recovered")
   - [x] **Added:** kill the worker, get "Worker down" from the external watchdog, restart, get "Worker back" (Drill 2: passed on rerun, first stale call, every cron call 200)
   - Also: worker now runs system jobs with zero agents (heartbeat, health monitor, db size, job queue); canary retired; watchdog fault isolation fixed after Drill 2's first run exposed two 500s.

**Carried out of Chat 1:**
- Railway trial ends about Oct 18. Decision: stay on Free. When the trial lapses the worker stops, the watchdog pushes "Worker down", and it gets redeployed by hand. Confirm with the 24-hour usage figures (due Oct 9).
- "JWT issued at future" (clock skew inside Supabase, between its API gateway and PostgREST, not the caller) shows up occasionally; the watchdog retry absorbs it. Escalate to Supabase only if 503s appear in the watchdog logs.
- Pinterest trial access pending. On approval, move the privacy URL to `https://valemont-command.vercel.app/privacy`.

### Chat 2 — Command core ✅ Done Oct 11, 2026

**Set up in this chat (as built):** Anthropic API key on Railway, Vercel (Production) and the root `.env` (Oct 10); $20 monthly budget (owner decision Oct 9; was $10). **Changed from plan:** the Google Calendar project is deferred (owner, Oct 9); seven ventures seeded, not nine (NCLEXCompass and Senior Care Systems dropped).

1. Goals (weekly and long-term, Monday reset, carry-over, history). PR #8.
   - [x] Unfinished goals carry to the next week automatically **(Oct 9: production rollover returned 1, then 0; the carried copy landed in week 2026-10-05)**
2. Ventures HQ (seven ventures seeded, detail view, append-only running log, dates). db/022–023.
   - [x] A venture item due today appears in the Today list **(Oct 9: owner's Phase 2 phone checklist, all green; Home TODAY reads `v_venture_today`)**
3. Capital Tracker on paper data, labeled PAPER, with history (daily `capital_snapshots`). PR #14.
   - [x] A paper bankroll entry shows in the total and the breakdown **(Oct 10: owner's signed-in `capital.spec` 9/9)**
4. Context layer and Wags: page-aware floating button, saved threads, provider registry. Includes the TypeScript twin of the AI budget guard. PR #16.
   - [x] Wags answers "what's due this week" from real venture and goal data **(Oct 10: owner's real call, `ai_usage` 70, snapshot 19)**
5. Morning Brief generator on Railway, sections that switch on as pillars register. PRs #20, #21.
   - [x] A brief generates at the scheduled time and arrives as a push **(Sun Oct 11: brief 173 generated 06:15 Chicago, Sonnet, 185 words, `ai_usage` 84 at $0.010789; delivery 45 / notification 134 sent 09:45:02, not late; owner confirmed arrival on the phone)**
   - Also: silent Wags proposals fixed (a generated "Proposing: …" line when a turn ends with no text); one shared Wags voice file; server actions return readable refusals instead of throwing; a zero-attempt void/missed invariant added in the database (db/024–025).

**Carried out of Chat 2:**
- ~~Goals' first real Monday~~ **Done Mon Oct 12** (the last carried item; read via `db_inspect`): `goals_rollover` ran 00:01:00 Chicago (05:01:00 UTC, ok 05:01:01, 0 failures) and carried the 3 weekly goals still open in week Oct 5 into week Oct 12 (carry_count 1); `goals_monday_push` ran 07:00 Chicago and notification 206 "Set your week" was sent 12:00:01 UTC, no error. The owner confirmed it arrived.
- Railway trial ends about Oct 18; redeploy the worker by hand on Free.
- ~~The silent-proposals before/after token comparison~~ **Done Oct 11:** message 260 has a model-written sentence before its proposal and no reasoning part, 254 output tokens against message 188's 544 with no text.

### Chat 3 — Learning engine, Home feed, Sports News ✓ (closed Oct 13; carried items below)

**Set up in this chat:** nothing new; RSS needs no keys.

1. Source registry, RSS ingest, dedupe, Haiku batch summaries, embeddings.
   - [x] All 13 seed sources ingest; every item shows a summary and the original link. **GREEN Oct 13 (owner, 13:28 Chicago)** on the owner's criterion: For you page one is summarized, not the whole backlog. Read via `db_inspect` at 18:27 UTC: `feed_for_you` page one (30) has 30 of 30 summaries on Home and 29 of 30 on Sports; the one without (story 527) was retired as headline-only after 2 failed tries, as designed.
     - **Worker RAM after the Phase 1 hotfix** (`job_health` RSS notes; boot 02:54:57 UTC Oct 13): 74 MB at boot; 129 MB at +2 h 10 m (nearest to +3 h); 133 MB at +5 h 05 m (nearest to +6 h); 130 MB at rest at 18:27 UTC (+15.5 h), 155 MB peak during an ingest, returned after it. Slope from +2 h to the latest reading: about +0.07 MB an hour, flat within rounding. From Oct 13 every job's log line carries its RSS note, so Railway keeps the history `job_health` overwrites.
     - The Oct 12 Step 7 report: `docs/feed_checks/report-2026-10-13/`.
2. Love / Neutral / Not Interested, interest profile, daily re-rank, seeded interests.
   - [x] Reactions visibly move the ranking. **Closed Oct 12 by the owner** on three grounds (design and record: `docs/feed_ranking.md`, owner decision 7):
     1. **The live Not Interested movement:** after 4 Not Interested taps on the topic, the held-out story went 64 → 159 against the control's 86 → 99, a net −82. **Not pre-registered:** the frozen check was the Love direction, which FAILED both its conditions because the run had 1 Love, not 10.
     2. **The Love unit test passes:** `tests/test_feed_rank.py` `TenLoves`, under the owner's amended rule (held-out 50 → 35 against control 51 → 62; the topic on page one 6 → 12). `TenNotInterested` holds the other direction.
     3. **⏰ Owner watch, due Sun Oct 19:** one week of Love effects on /settings/feed. Open until then.
   - Also Oct 12: db/041 split the film/TV love seed. Hollywood and US dealmaking and the major festivals are loves; international and regional TV/film markets are not interested.
3. Sports News for CFB, NFL, NBA, F1 and Golf on the same engine.
   - [x] Filter chips by sport; reactions train the sports profile separately. **GREEN Oct 13 (owner, 17:08 Chicago):**
     - `e2e/sports.spec.ts` (owner, phone): the chips keep their choice in the URL through the tabs; a chip shows only its sport; **a Love on /sports writes pillar `sports` only, never `home`** (`storyReactions` reads back `[{pillar: sports, reaction: love}]`); a confirmed move updates the player's current team; a test move is invisible without the e2e marker. Owner: GREEN.
     - Owner screenshot review of /sports (All, golf), /settings/feed (a proposed move), /news (All, deals) and Home's short feed, both themes, phone and desktop: approved (after the 16:39 fixes).
     - The read path: db/042 (sport chips filter before ranking, event boosts, the per-follow entity cap on Sports page one, move proposals; applied Oct 13 20:26:05 UTC) and db/043 (the cross-in cap: /news is Home's pillar only, Home's top 10 at most 2 tier-1 sports stories; applied 21:53:59 UTC). `tests_live -v` on the merge: 318 OK, 0 skipped.
     - **Scope addition, /news with category chips** (owner, Oct 12): `e2e/news.spec.ts` 4/4 (owner, before the cross-in cap); categories shipped as recorded in `docs/feed_checks/recategorize-2026-10-13-final/README.md` (93 Haiku calls, $0.046755 for the day).
     - **Merged:** PR #27, merge `922e22d`. Live Oct 13: Railway deployment of `922e22d` (worker boot 22:22:05 UTC; `feed_ingest`, `feed_summarize`, `feed_score`, `feed_why` ok, 0 failures); Vercel production `valemont-agents-6uvmhe1s9` Ready 22:20:56 UTC on `valemont-command.vercel.app`. Logged out, /, /news, /sports and /settings/feed redirect to sign-in; the pages' reads on production data (db_inspect): Home 31 rows with 2 cross-ins in its top 10, /news 0 cross-ins at any position, /sports and its golf chip a full page.

**Chat 3 close-out (Oct 13).** Every checklist item above is GREEN with its evidence. Migrations this chat: `db/032`–`db/043`, all applied and recorded (CLAUDE.md, Current State); `db/044` (broadcaster and league entities) is the close-out follow-up. Carried items, with dates:

- **Sun Oct 19:**
  - the owner's one-week watch of Love effects on /settings/feed (Phase 2, owner decision 7);
  - the shadow `drop` review: the Oct 12 report found ~17% of non-none labels wrong, 3 of them a love (yachts); likely retire the shadow classifier rather than turn it on;
  - a watch on duplicate merges of the Skins Game kind (one event, several stories). **Added Oct 14 (owner): cross-source clustering of official tech items.** OpenAI's usage-tier change arrived as two separate stories: 8317 from `openai-api-changelog` ("Simplified API usage tiers from five to three…", dated Oct 6) and 8941 from `openai-community-announcements` ("Update to OpenAI API Rate Limits", Oct 6 18:41 UTC). One launch can come in through the changelog, the community and the SDK feeds at once; look at why they don't cluster. Both retired from Tech For you on db/048's backfill window, so nothing is on screen now. No code before the review.
  - **Added Oct 14 (owner): repo why lines that pass only by naming Claude Code**, with no concrete action (day one: universal-modder, "agent-driven workflows in Tsims's Claude Code setup"). If it is a pattern, the dev-workflow target needs "names what it would do", not just "names the tool" (`docs/tech_hub.md` §7.2b). No change before the review.
- **Mon Oct 20:** the NFL props archive moves to Supabase Storage: design it (Step 0) before week 6 is archived. Week 5's candles and prints took ~34 MB; weeks 5–18 at that rate are ~470 MB, the whole 500 MB tier (CLAUDE.md, RECURRING).
- ~~**Owner decision, made Oct 13:** a free Supabase staging project for migration dry runs.~~ **Reversed Oct 13 (owner, Chat 4 planning): no staging project.** Migrations stay paste-to-production; the rolled-back self-test DO block is the guard, and db/042's lesson stays in CLAUDE.md §5 (a TRUNCATE assertion names every referencing table).

### Chat 4 — Tech Hub and Screening Room

**Set up in this chat:** GitHub fine-grained token, public read only (Phase 2); TMDB API key (Phase 3). ~~Reddit script app~~: dropped (§4).

0. ~~**Step 0: the Supabase staging project.**~~ **Struck Oct 13 (owner, Chat 4 planning): no staging project**; migrations stay paste-to-production (CLAUDE.md §5).

**Owner decisions, Oct 13 (Chat 4 planning):**
- Reddit is dropped from Tech Hub: Reddit closed self-service Data API access on Nov 11, 2025 (§4, with the source).
- Tech Hub ingests on the existing 30-minute feed cycle.
- Tech Hub pushes only for free credits and promos, at most 3 per Chicago day.

1. Tech Hub: official changelogs and Hacker News (Phase 1), GitHub trending with a "why this matters to you" line (Phase 2; its repos migration takes the next free number, since db/045–048 went to Phase 1's fixes).
   - [x] A new Claude or OpenAI release shows up within one ingest cycle. **Phase 1 GREEN Oct 14 (owner)**, with three watch items that do not block Phase 2 (below): two closed Oct 14, one pending. The feed path met it: `-m scripts.tech_latency` at 06:10 UTC Oct 14 showed 3 releases first seen after deploy (claude-code v2.1.299 24.4 min, openai-python v3.30.0 12.7 min and v3.31.0 13.3 min), 0 over the limit.
     - **Owner checks, Oct 14:** `e2e/tech.spec.ts` on phone 7/7 pass; the screenshot gate on phone and desktop, both themes, approved; the forced test push (`-m scripts.tech_test_push`) arrived with the phone locked and opened the story: notification 353 ("Free credits (test): Update to OpenAI API Rate Limits", `/tech/story/8941`, sent 06:07:03 UTC, no error), `tech_credit_pushes` row 76 `is_test`, so it used none of the day's 3 real pushes.
     - **Watch items (do not block Phase 2; two closed by the owner Oct 14, one pending):**
       1. **CLOSED GREEN (owner, Oct 14), with a caveat.** Page-watcher latency: the first anthropic.com/news, claude.com/blog or openai.com/news post first seen after deploy. None yet at 06:10 UTC Oct 14. At 20:25 UTC (`-m scripts.tech_latency --since 2026-10-14T06:22:00Z`): anthropic-news 2 and claude-blog 1, all first seen on the stated day (date-only sources); openai-news 1 date-only pass and 3 over 30 min (Third Moment Research 533 min, Amp 323, SentinelOne 383), with published times exactly 07:00, 12:00 and 12:00 UTC. The source fetched every 30 min with 0 failures, so the lag is attributed to the source's scheduled timestamps, not the worker. **This is an inference, recorded as one:** what each earlier fetch contained was not logged. Phase 2 adds each fetch's newest 3 item GUIDs to its INFO log line so the next late item can be checked against earlier fetches.
       2. **CLOSED (owner, Oct 14). New baseline for Phase 2: 138 MB at rest.** Worker memory at rest against ~130 MB, from the Railway log RSS lines; due after 08:50 UTC Oct 14. **Read 20:25 UTC Oct 14** (deployment `4fce67ec`, boot 06:22:38 UTC; all 6,902 `valemont.jobs` RSS lines since boot, 843 heartbeats, one a minute, none missing): 75 MB at boot; at rest 126–129 MB from 07Z to 14Z, then two steps, +5 MB at the 14:45 `morning_brief_push` and +4 MB at the 15:25 ingest, to 136–138 MB; 134 MB before the 20:22 ingest. Ingest peak 146–156 MB to 14:54, then 154–168 MB, highest **168 MB at 15:55**, back to 134–139 MB after every run. Slope (OLS on heartbeats): +1.06 MB/h from 07Z, which is the two steps; **−0.19 MB/h since 15:30Z**, flat. Against the baseline: at rest +4 to +8 MB, peak +13 MB. The owner's reading: flat, returns after ingest; the +5/+4 MB steps are one-time loads.
       3. **PENDING:** the why-it-matters Haiku cost for one full Chicago day. Oct 14 Chicago ends 05:00 UTC Oct 15; not read yet.
     - Migrations: db/045–db/048, all applied and recorded (CLAUDE.md, Current State). PRs #29–#34.
   - **Phase 2, GitHub repos: GREEN Oct 14 (owner)**, with two watch items that do not block Phase 3 (below). PRs #36–#39. Design, decisions, the day-one baseline and grade: `docs/tech_hub.md` §7. `db/049_repos.sql` **applied 21:07:08 UTC Oct 14** and `db/050` (the measured resurface baseline, owner's change) **applied 21:12:56 UTC Oct 14**, both verified (CLAUDE.md Current State). `tests_live -v` on #39: 360 OK, 0 skipped.
     - [x] The Repos chip shows today's surfaced repos (8 max), each with stars, stars_7d or a labelled estimate, why-it-matters and the link. **Screenshot gate approved by the owner, phone and desktop, both themes (Oct 14).**
     - [x] At least half of day one's repos are something the owner would plausibly use: **owner's grade: repos fine; why lines 7/8 concrete** after the repo-why fix (#39; the 8 lines are in `docs/tech_hub.md` §7.2b).
     - [ ] A Not interested on a repo topic visibly drops that kind of repo over the next two daily runs: **watch item, Oct 15–16 runs.**
     - [ ] No repo appears twice outside the resurface rule: **watch item, Oct 15–16 runs** (the database enforces it: db/049–050's trigger).
     - [x] Wags answers "any repos worth using this week?" from real rows: **green (owner, Oct 14).**
     - [x] The token is only in Railway and the root .env (checked by name: absent on Vercel, `GITHUB_TOKEN` nowhere); search calls stay under the limit: **9 search, 125 core, 2 trending per run** (the boot run's job note, 21:29 UTC Oct 14).
     - [x] Worker RAM at rest within ~15 MB of 138 MB: 130–140 MB through the first repo run and the redeploys (job notes and Railway RSS lines, Oct 14).
     - **Watch items (do not block Phase 3), report each on the Oct 15–16 runs:**
       1. A Not interested on a repo topic drops that kind of repo in the next two daily runs.
       2. No repo surfaces twice outside the resurface rule.
2. Screening Room: TMDB search, watchlist, currently watching, release dates, trailers, where to stream.
   - **Phase 3, Screening Room core: owner checks green Oct 15, two items pending.** PRs #42–#43; db/051–db/052 applied and verified. Design: `docs/screening.md`. `tests_live -v` on #42: 369 OK, 0 skipped.
     - [x] Search finds any show or movie in under a second; adding it to a shelf sticks (owner, Oct 15)
     - [x] A title page shows the trailer inline and "Tonight on your services" first, correct for at least 3 titles checked by hand (owner, Oct 15)
     - [x] Want → Watching → Finished works; Finished records the date (owner; `e2e/screening.spec.ts`)
     - [x] Upcoming shows the next episode or release for the watchlist (owner, Oct 15)
     - [x] The Trailers tab shows new trailers within one cycle of posting, most matched to a title: **CLOSED GREEN (owner, Oct 16).** YouTube's feeds came back by 05:20 UTC Oct 15 (the outage never reached 24 h). Of 36 trailers to 00:10 UTC Oct 16, 23 matched to a title; 29 were first-fetch backfill or seeded; all 7 live ones were first seen within one cycle (median 21.2 min, max 21.4).
     - [x] Wags answers "what's on my watchlist and what's coming up?" (owner, Oct 15)
     - [x] TMDB_READ_TOKEN never in a client bundle (lint `check:tmdb-token`; a scan of the built client bundle: 0 of 42 files) and never printed
     - [ ] Worker RAM at rest: **pending**, on the owner's rule (Oct 16): the 15 MB band is a leak check, not a budget; a flat 6+ hour curve at rest on #50's worker is the new baseline and closes this item and Phase 4's; investigate only past ~160 MB at rest (CLAUDE.md, Chat 4 Phase 4).
     - Screenshot gate: green (owner, Oct 15).
   - **Phase 4, Screening Room recommendations: owner checks green Oct 15; six items wait on the calendar.** PRs #46 (merged 19:53:58 UTC Oct 15, ahead of the egress follow-up; owner kept it), #50 (stale cross-in rescore). db/053 applied 19:36:32 UTC Oct 15 (third paste). Design: `docs/screening.md` §7. Full `tests_live -v` on #50, metered: 392 tests, 391 OK, 0 skipped, ~2.24 MB; the one failure (the twin test, story 15462's stale flag) passed alone after #50 deployed.
     - [x] Day one, before any reaction: at least 8 of the 12 For you picks fit the seeds, each naming its "because", none already seen (owner, Oct 15). The first `screening_recs` run: 20:07:49 UTC Oct 15, 294 scored, 271 eligible.
     - [x] The seen-it pass: all 30 answered (owner, Oct 15 evening; 01:47–01:48 UTC Oct 16): 12 "Seen, loved", 18 "Haven't seen".
     - [x] Reactions given (owner, Oct 15): 3 Not interested on For you cards (Bonanza, Deadwood, Law & Order) and 3 Loves (Pretty Woman on its title page; the trailers "In a Holidaze" and "Frisco King"). Each queued a re-rank: `screening_rec_runs` 7–11, loves 18 → 30 with the seen-it pass, not interested 0 → 3, by 03:23 UTC Oct 16.
     - [x] Shelves set (owner, Oct 15): 2 Watching, 2 Finished.
     - [ ] The next refresh visibly shifts toward the Loves: **pending (calendar)**, the next refresh's For you against day one's (`screening_rec_runs.top`).
     - [ ] Nothing marked seen ever appears in recs: **pending (calendar)**, checked across the next 2 refreshes.
     - [ ] The real release push fires the first morning a watchlisted title drops: **pending (calendar).**
     - [ ] The test release push arrives at 08:30 and opens the title: **pending, not run** (0 test rows in `release_pushes`, 0 release notifications; `-m scripts.screening_test_push` arms it).
     - [ ] `e2e/screening-recs.spec.ts` (phone): **pending, not run** (no test title of its kinds exists).
     - [ ] Screenshot gate (`e2e/screens-screening-recs.spec.ts`, phone and desktop, both themes): **pending, not run** (no `e2e/screenshots/chat4-p4/` in this checkout).
     - [ ] A watchlisted title's page shows "In the news" when Home has a story about it: **not yet reported.**
     - [ ] The Brief's Screening line appears; Wags answers "what should I watch tonight?" from the owner's services: **not yet reported.**
     - [ ] Trailers For you is ranked by taste, and works while YouTube RSS is down (TMDB source): **not yet reported** (the RSS outage ended before Phase 4 shipped; the TMDB path brought 11 trailers on its first run).
     - [ ] Worker RAM at rest: **pending (calendar)**, the 6 h curve on #50's worker after 07:15 UTC Oct 16; flat means the new baseline, and it closes this item and Phase 3's (owner's rule, Oct 16).

### Chat 5 — The Arsenal ✓ (closed Nov 4, 2026; carried items below)

**Set up in this chat:** nothing new.

1. Daily drop (2–3 references, rotating categories) and Power Word of the Day.
   - [x] Each card has origin, meaning, a deploy line and the room it plays in. **Phase 1 GREEN 2026-10-21 (owner).** Drop 331 (Oct 21, 10:30:00 UTC): refs 199 *Keep your enemies closer* (film_tv, negotiation), 711 *See's Candies* (finance_business, boardroom), 205 *Miracle on Ice* (sports, homies), each with an outcome check on record (`nnn`); Power Word 161 *incumbent* (pitch); rooms distinct; no top-up. Brief 1168 carried the Arsenal line ("Power Word: incumbent. Strongest reference: See's Candies, for the boardroom.") and the Screening line, pushed 09:45:00 Chicago (delivery 440 → notification 603, `sent`). Owner runs: `arsenal.spec` 8/8 phone; `screens-arsenal` phone and desktop, both themes. **Carried, non-blocking:** RSS 150 MB at rest ~20 h after boot (6 h read pending); the 544 vs 5,572 embedding-clear gap; verifier yield (~40%); the over-cap why-line trim.
2. Arm Me box, My Arsenal saves, weekly quiz.
   - [x] Arm Me returns three references for a typed situation, well under a minute. **Phase 2 CLOSED 2026-11-03 (owner).** **Owner decision 2026-11-03: the 10 s target is dropped; the bar is "well under a minute"** (no split, no timing instrumentation). The first 5 real requests (Nov 3, 25 and 28–31, Sonnet) measured 9.2–11.5 s total (first card 4.8–7.5 s), ~$0.020 each, no error: they pass the bar. Requests 28 and 29 showed only 2 cards (a second "From your Arsenal" card suppressed), so **always 3** (PR #69, merge `997ca47`, live 20:02:16 UTC Nov 3): ask for 4, keep the first 3 that pass, and fill any slot still empty with one more call; HIS ARSENAL in the prompt capped to its 30 most relevant entries; both requests replayed in `e2e/arsenal-unit.spec.ts` (159 unit tests passed). Verify-on-save settled all 4 saved arm cards on the first attempt: 1852 corrected and 1965 verified (outcome checks `nnn`), 1962 and 1964 unverified (both sources insufficient); the stranded-save sweep (PR #68) found none. **Saves, unsave, Undo, My Arsenal and the quiz: verified by specs, per the owner (Nov 3)**: the owner's Oct 21 runs (owner-reported Nov 3): `arsenal-arm` 7/7, `arsenal-saved` 6/6 on rerun, `arsenal-quiz` 3/3, `arsenal` 8/8, `screens-arsenal-p2` phone and desktop pass. The Undo fix that came after them: **not re-run (owner)**.
     - **Carried:** (1) **the 3-card check on real requests** rides on the owner's next natural Arm Me uses: report the first 3 (cards shown, any fill-up, input tokens against the ~4,000 estimate, cost); 0 since the deploy. (2) **The first real Monday quiz**: it needs 4+ saves; the owner has 7 (all references), 0 real quizzes as of Nov 3. (3) Input tokens: the ≤ 3,000 target is likely missed (~1,700 of ~5,200 is not prompt text; estimate ~4,000 after the cap), settled by the first real rows.
3. Screening Room hook: marking a show finished drafts its references into the Arsenal.
   - [x] Finishing a show produces new Arsenal cards tagged to it. **Phase 3 CLOSED 2026-11-04 (owner), on the backfill.** PR #71 (merge `b621ac0`, live 21:27 UTC Nov 3); db/062 (one hook per title ever; the `watch_status` finish trigger). The backfill of the 8 titles Finished before db/062 (hooks 57–64): 28 cards tagged to their titles, 8 cleared (corrected, outcome `nnn`), 20 unverified; 7 Power Words (5 verified); $0.305 in all, ~$0.038 a title. Owner runs: `arsenal-hook`, `screens-arsenal-hook` phone and desktop passed; the 390 px From-line check: not run (owner). Detail: CLAUDE.md, Chat 5 Phase 3; `docs/arsenal.md` §10.
4. Verifier yield (Chat 5's last item, owner Nov 4).
   - [x] **STOPPED by the owner, Nov 4: the clear rate does not block.** An unverified card never drops, supply is covered by the refill rule (PR #64), and precision held (known-bad 7/7 in every run). The ≥ 70% target was never met. Shipped: PR #75 (escalation removed; the bar amended to should-clear ≥ 2/10; re-verify by group; db/063) and PR #76 (the pool's full never-repeat list with keys; the hook's cap of 60; refusals on the record, db/064). The fresh batch on #76 (runs 151–153): 33 of 36 inserted, 0 invalid references, clear rate 32% (12 of 37). The apples-to-apples comparison and the re-verifications are skipped. Detail: `docs/arsenal.md` §11.7–§11.9.
   - [x] **The outcome control reruns once before refusing** (owner, Nov 4; PR #77): each failed control is logged with its votes and reason. On Nov 4 the worker's controls refused 14 of 19 passes; its retries still checked all 14 cleared references from runs 120 and 151 (`nnn`, controls 3/3). **Custer failed repeatedly**: 2 of 3 read-only passes, because retrieval read the 1936 film serial's page. **Fixed by pinning each control's page (PR #78):** 3 read-only passes, 9 of 9 right.

**Chat 5 CLOSED 2026-11-04 (owner).** Carried, each pending until read:
- **Verifier recall on source-thin cards** (the second source off-topic or a list of quotes; `docs/arsenal.md` §11.3).
- **125 unspent re-verifications**: the real unverified stay flagged, one re-verification each still unspent.
- **The worker's next outcome run with the pinned controls (PR #78):** its control result is pending until a run has references to check. The controls' pages are pinned; 3 read-only passes were right 9 of 9.
- **The 3-card check on real Arm Me use**: the first 3 real requests since PR #69 (0 as of Nov 4).
- **The first real Monday quiz, Mon Nov 9** (7 saves, the quiz needs 4).
- From the phases: the Undo fix not re-run; the 390 px "From <title>" check not run; worker RSS at rest (6 h read pending).

### Chat 6 — The Lookbook and the vision service

**Moved last (owner, 2026-11-02):** it is built after Chats 7, 8, 9 and 10–12, just before Chat 13 (§6, "Sequence change").

**Set up in this chat:** Pinterest app credentials (applied for Oct 8, pending), Unsplash and Pexels keys.

1. Shared vision service: image in, structured JSON out, confidence per field.
   - [ ] The same service tags an outfit photo and reads a test slip screenshot
2. Pinterest: OAuth sync if approved, public board RSS fallback otherwise.
   - [ ] Your boards appear organized by board within one sync
3. Uploads from the share sheet and camera roll, custom categories, auto-tagging.
   - [ ] A screenshot or a shared image lands in the Lookbook. (Changed 2026-11-30, owner: Instagram shares a post link, not an image, and the installed PWA cannot be a share target on iOS; WebKit bug 194593. The path is the iOS Shortcut; `docs/fitlab_plan.md` H1.)
4. Discovery feed (Unsplash and Pexels) with learning; Style DNA with fit and IG suggestions.
   - [ ] Style DNA summary updates after new saves (Fit Lab 6.5, db/100: built Dec 1, `docs/fitlab_phase65.md`; pending the owner's check)

### Chat 7 — Sports data layer and Game Day ✓ (closed Nov 6, 2026; carried items below)

**Set up in this chat:** nothing new; ESPN needs no key. API-Sports free key only if the fallback is needed.

1. ESPN adapter with schema checks, API-Sports fallback, `sports_events`, mapping to Kalshi event tickers.
   - [x] Tonight's games across your five sports show times, channels and matchups (in `sports_events`; the page is item 2)
   - [x] Every NFL and NBA game links to its Kalshi event: every one inside Kalshi's listed window (Phase 2, Nov 5: NFL 29, NBA 25); each game past it is `not_listed` until Kalshi lists it

**Phase 1 (ESPN adapter, `sports_events`): GREEN 2026-11-04 (owner).** PRs #79 (merge `6b73d87`) and #80 (merge `89bbf12`); db/065 (NOTICE not seen, owner saw only "Success"; log row present). Evidence, read via db_inspect and the 60 s job notes:
- PHI at DET (nba 401909922): scheduled 20:00:26 UTC → live 00:13:39 UTC at the tip → every change written within its minute (end Q1 00:41, halftime 01:27, Q3 01:42, end Q3 02:11) → final 02:57:45 UTC, 112–106.
- 0 unchanged writes over 380 live runs after the cache fix.
- ESPN ~214 calls an hour at peak (00 UTC), ~3.4 MB over the wire; Supabase ~0 KB a live run, ~12 KB a schedule run.
- RAM: new baseline ~155 MB at rest (148–158 MB 21:00–02:40 UTC, one 161 MB heartbeat; 151 MB at 03:29 UTC past 6 h, flat): closed.
- The seen-rows map's 60-day ceiling: owner-accepted.
- Watch: golf live `score` on PGA round 1 (Thu Nov 5); the F1 sprint shape at the first sprint weekend.
- PGA R1, Nov 5: leaders parse on production (Chris Kirk, 1, thru 18, −9); `followed` `[]` correctly (neither golfer in the field), so that check stays pending. The same day `sports_schedule` began failing PGA on future tournaments with no field yet. PR #84 fixed it (merge `1db01e7`); the boot run passed at 20:16:05 UTC, and "Recovered" was pushed.

**Phase 2 (Kalshi mapping, db/066): GREEN 2026-11-05 (owner).** The 22:00 UTC `kalshi_map` run: 0 sent / 0 written / 0 conflicts (sent = changed), 15 Kalshi calls, 0 429s, 7.5 s, ~95 KB read; USC at Indiana linked (db/067; `KXNCAAFGAME-26NOV14USCIND`, 21:34:35 UTC). Hobby funded (owner, Nov 5). PR #83 merge `d174095` (20:03:28 UTC); worker boot 20:03:58 UTC with `kalshi_map` registered. Read via db_inspect and the Railway log:
- First run (20:04:29–20:05:17 UTC): 802 sent and written, 0 conflicts, 0 relinks; contract 14/14; 33 Kalshi calls (4 × 429), 48.4 s, ~97 KB read, RSS 102 MB (peak 106).
- Every NFL (29) and NBA (25) game inside Kalshi's listed window linked; each not_listed starts after the series' latest listed event (NFL 1, NBA 28). NFL and CFB rows reach 14 days (Nov 20).
- Every not_linked carries its reason. USC at Indiana (cfb) is an alias gap (`IU → IND` exists for mcbb, not cfb; Kalshi `KXNCAAFGAME-26NOV14USCIND`): a db/067 row, the owner's call. Detail: CLAUDE.md, Chat 7 Phase 2.
- After #84's reboot: sent 333 (a restart re-sends every non-linked row), and the database wrote only the 4 that changed. No 429 has failed a run.
- Carried, not part of the GREEN: RSS at rest past 6 h. The #87/#88/#89 reboots cut #84's curve; it is read from the last boot (CLAUDE.md, Chat 7 Phase 2). **Closed Nov 6 on #91's boot (close-out below).**
2. Game Day page and tonight's slate in the Morning Brief.
   - [x] Tapping a game opens its detail page (bets attach in Chat 9): the owner's Nov 5 phone checks worked the card and the detail page (findings 1–5, fixed in #91)

**Phase 3 (Game Day, db/068, db/069): merged and deployed 2026-11-05** (PR #88 merge `419a4ba`; db/068 applied 21:25:58 UTC, gate 502 OK / 0 skipped, KB not captured; db/069 (PR #89: NFL first on any night it plays; `e2e_marker_ok` fails closed) applied 22:05:16 UTC, gate 506 OK / 0 skipped, ~2.92 MB). The owner's phone checks and screenshot gate are pending. Design, Step 0 findings, measured KB and the pending list: `docs/gameday.md`. Pre-paste: db/068 passed its self-test and 18 mutations on a scratch copy of production's schema and sports rows; `tests_live/test_gameday_sql.py` 9/9 there; `tests/` 1329 OK; `pnpm test:unit` 183.

**Phase 3 polish: PR #91 (merge `5cbd991`, 01:05:06 UTC Nov 6), no migration.** The owner's Nov 5 phone findings 1–5 (item 6 was not provided): each network named once (the gold chip when on the owner's services); the golf leader as "Leader: Chris Kirk −9 (thru 18)"; a live time-TBD round shows its round, not TBD; WWT R1's "Not checked yet" (`kalshi_map` now reads a time-TBD row one day longer); the golf course from ESPN's core API. `tests/` 1341 OK; `pnpm test:unit` 187; `gameday.spec` logged out 4/4. Railway deployment `ca77bfbc` SUCCESS, boot 01:05:37 UTC Nov 6.

**The first brief with a Game Day section, Fri Nov 6** (read via db_inspect): brief 1650, real, `claude-sonnet-5-5`, not a fallback, 249 words, 12:15:20 UTC (06:15 Chicago, CST since Nov 1), `ai_usage` 9598 ($0.017445). Game Day, as stored: "CFB: Nebraska Cornhuskers at Illinois Fighting Illini, 7:00 PM on Fox." / "CFB: TCU Horned Frogs at No. 22 Arizona Wildcats, 9:15 PM on ESPN." / "CFB: Virginia Tech Hokies at SMU Mustangs, 6:00 PM on ESPN." / "CFB: South Florida Bulls at East Carolina Pirates, 6:30 PM on ESPN2."
- **The 09:45 push failed:** Apple answered 410 to the 14:30 UTC release push (notification 993), so the worker marked the only subscription (17) inactive, and `morning_brief_push` raised "no active push subscriptions" at 15:45:01 UTC. The owner re-subscribed (subscription 794, 17:19:56 UTC; test push 994 sent 17:20:07 UTC, arrival confirmed by the owner); the brief was then pushed by hand (`scripts.morning_brief --push`): delivery 638 → notification 995, `sent` 17:20:50 UTC, Late.
- **The golf line was trimmed:** `gameday_brief` returned 5 lines (the 4 above and "Golf, World Wide Technology Championship: R2 today; Chris Kirk leads at -9 after R1."); with it the brief was 263 words against the 260 cap, so `fit_data_lines` dropped the section's last line.
- **Order and NBA:** rank, not the start time, ordered the lines inside a tier (9:15 before 6:00), and two national NBA games (PHI at CLE, POR at LAL, Prime Video, tier 3) lost to five tier 1–2 CFB games for the 4 lines golf left. **db/070 (PR #92, owner's rule):** the best national NBA game always gets a line; lines read NFL first, then the tier, then the start time. Self-test and 5 mutations on a scratch copy; **the paste is pending.**

**Chat 7 CLOSED 2026-11-06 (owner).** Phase 1 GREEN Nov 4 (PRs #79, #80, #84; db/065), Phase 2 GREEN Nov 5 (PRs #83, #86, #87; db/066, db/067), Phase 3 merged Nov 5 with its polish Nov 6 (PRs #88, #89, #91; db/068, db/069). Migrations db/065–db/069, all applied (CLAUDE.md, Current State).
- **Worker RSS, closed: the new baseline is ~140–150 MB at rest** (owner). Read from Railway's log, 9,180 RSS lines from #91's boot (01:05:37 UTC Nov 6) to 17:13:59 UTC, ~16 h: boot 77 MB; hourly heartbeat medians 144–146 MB (02–05 UTC), 148–152 MB (06–12 UTC), 140–144 MB (13–17 UTC); peaks 165 MB at the 10:00 UTC cluster (`sports_schedule`, `kalshi_map`, `feed_profile`, `feed_ingest` together), the heartbeat over 160 only twice (164 at 10:06, 161 at 10:36, both inside ingest); slope −0.26 MB/h from boot + 1 h, −1.1 MB/h from boot + 6 h.
- **Sports jobs, Nov 6** (`job_health` and every failed/error log line since boot): `sports_live`, `sports_schedule`, `kalshi_map` ok, 0 failures, no failed run. The only sports alerts since Nov 5: "sports_schedule needs attention" 20:02:38 UTC Nov 5 (929) and "Recovered" 20:16:48 UTC (930), PR #84's fix.
- **Railway:** Hobby funded Nov 5 (owner); the Railway CLI logged in on this machine (`railway whoami` names the owner's account, Nov 6), which closes the Nov 2 "logged out" note.

Carried, each pending until read:
- **Scheffler and Koepka's live position:** the first week either plays (fixture-verified only; neither was in the WWT field).
- **The F1 sprint shape:** the first sprint weekend (an unknown session type fails loud).
- **The push subscription:** 17 retired by Apple (410) at 14:30 UTC Nov 6; re-subscribed as 794 at 17:19:56 UTC. Closed by the test push (994) **and tomorrow's 09:45 push (Sat Nov 7): pending.**
- **Chat 4's release-push reading (3):** the first real release push fired (notification 993, "Tonight: The Rainmaker on Prime Video", 14:30 UTC Nov 6) and was not delivered (410). Still pending: a delivered one.
- ~~**db/070 (PR #92)**~~ **Done Nov 6:** owner-approved, applied 17:44:00 UTC, gate 507 of 508 OK (1 pooler connection error, its class rerun 5/5), merged `fbf1e44` 18:06:25 UTC (CLAUDE.md, Current State, db/070). **Pending:** the first scheduled brief on it (Sat Nov 7).
- ~~**The Game Day line the word cap drops**~~ **Decided and shipped in #92 (owner, Nov 6):** an F1 line (a race weekend) and a golf line naming a followed player (Scheffler, Koepka) are protected; the lowest non-Alabama CFB line is trimmed instead (else the lowest unprotected line). A golf line with no followed player still goes first, as on Nov 6. Fast tests both ways (`tests/` 1346 OK). **Pending:** the first real brief where it applies.
- **RaceFans: retired (owner, Nov 6), PR #94, open.** The worker got a 200 that was not a feed on every fetch since 01:06 UTC Nov 6 (last good 00:43 UTC; last new item 11:32 UTC Nov 5); the same request from the owner's machine returned valid RSS. A block on Railway's IP is likely, not confirmed.
- **From Phase 3, owner-verified Nov 5 (owner's report, Nov 6):** the Kalshi link opened the right market; Wags answered "what's on tonight?"; `e2e/gameday.spec.ts` 9/9 and `screens-gameday` 2/2. **The #91 screenshot re-run: owner-approved (Nov 6).** **Not provided, pending:** phone item 6.
- **Week 9 props archive, Tue Nov 10**, then every Tuesday to week 18 on Tue Jan 12 (CLAUDE.md, RECURRING).
- **The first real Monday quiz, Mon Nov 9.**
- **Chat 5's carries:** the outcome run with the pinned controls; the 3-card Arm Me check; the Undo fix re-run; the 390 px From-line check.
- **Retention follow-ups** (clearing centroids, a 14-day similarity log): parked until the database passes ~350 MB (owner, Nov 6).

### Chat 8 — Betting: consensus engine and Parlay Generator

**Prerequisite (owner, 2026-11-02): Railway Hobby is funded before this chat starts.** Met 2026-11-05 (owner).

**Set up in this chat:** The Odds API free key. Kalshi needs none.

1. Kalshi discovery across every sport series, combo eligibility, fee schedule.
   - [x] Daily list of every open Kalshi sports market, grouped by sport, with fees **(Phase 1 GREEN, owner, Nov 9)**
   - **Phase 1 status (Nov 6): built, db/071 applied, not merged** (`docs/kalshi_board.md`; CLAUDE.md §7, Chat 8 Phase 1). First real run from the owner's machine: 36,048 markets in 4,844 events, 603 series; combo-eligible 20,146 markets in 1,926 events; NO complement 0 mismatches; 0 429s; 422 s. Over budget, open: Postgres ~15.8 MB (target 10) and peak RSS +26.7 MB on Windows (budget +20; the worker's Linux reading pending). The box ticks when the worker's own runs have filled it.
   - **Nov 7: merged (#97) and running on the worker** (CLAUDE.md §7, Chat 8 Phase 1, for the readings). Pull peaks +22, +20, +21, +13 MB (≤ +35: pass). #99 excluded KXNFLPASSYDSPRECISE (a per-yard duplicate that overflowed the page cap) and isolates any overflow. #100 (db/072) rebuilt the refresh (per event, 3 h, ≤ 300 calls and 300 s; it stays as built, owner), made ladders and escalators `payout = 'scalar'` (**Phase 4's leg universe is binary only**), counted not-yet-open events instead of failing, and fixed the parser: the first pull on it had 0 binary parse misses, 414 scalar rows, 0 429s. Steady state (4c, 06:01 UTC Nov 8): the board 28.1 MB with indexes (54,608 markets), the database ~272 MB; **the budget is now ≤ 35 MB (owner, Nov 8; 25 MB retired)**, the shrinks still parked until ~350 MB. Open: the refresh median over Sunday's slate, the owner's e2e and phone check.
   - **Nov 9: Phase 1 GREEN (owner).** Owner checks: phone checklist green, `e2e/betting.spec.ts` phone 4/4 (32.8 s). Sunday's refresh (08:00–23:00 Chicago, read from the Railway log): 58 runs, median 97 s, worst 283 s, 429s 0.29% (both thresholds pass). Board 30.4 MB (≤ 35), worker RSS at rest 137–149 MB. The 15:30 UTC Nov 9 pull failed on four Copa del Rey series listed before their markets opened; hotfix #102 + #103 (owner's rule): each event of a series with no open market is asked with no status filter, any non-open status counts as `not_open` by status, zero markets as `no_markets`, and the run fails only past 2% zero-market events or when a five-league game series (the registry's `kalshi_series`) has every window event at zero (`docs/kalshi_board.md` §3). **The last read, closed:** the 21:30 UTC Nov 9 pull on #103 (worker `3592ab5c`): ok, 146 s, 13,712 markets, `no_markets=0, not_open=4 (finalized 3, initialized 1; KXCOPADELREYADVANCE, KXNBAH2HPTSMARGIN)`, the first `not_open` on live data; parse misses 2, 0 429s, job peak 152 MB.
2. Consensus engine: de-vigged sportsbook lines blended with the Kalshi mid; edge net of fees.
   - [x] Each leg shows model probability, Kalshi price, fee and net edge **(Phase 2 GREEN, owner, Nov 10)**
   - **Phase 2 status (Nov 9): built, db/073 applied, not merged** (`docs/consensus.md`; CLAUDE.md §7, Chat 8 Phase 2). Owner decisions: power de-vig, books (≥ 2 at the exact line) / espn / kalshi tiers, 0.7 / 0.3 blend, normalization band 0.95–1.05, edge net of the taker fee, `edge_claimed` never on the kalshi tier (display only; the 2¢ margin is Phase 4's pre-registration), Option B credits (~340/month) under the 450 guard, `book_lines` collapsed (~14 MB/year). First real run (23:02 UTC Nov 9): 9 credits, legs books 58 / espn 181 / kalshi 13,235, 0 Odds API misses; its claimed edges were mostly a stale board price (the refresh's cap), which Phase 4's re-quote at commit covers. Gate: `tests/` 1,462 OK; metered `tests_live -v` 529, 1 pre-existing flake (by name 5/5), ~2.82 MB. The box ticks after the merge, on the worker's first scheduled runs and the owner's phone check.
   - **Nov 10: Phase 2 GREEN (owner).** Merged: #106 (`ee6af90`, 01:41:53 UTC Nov 10, db/073–db/074), then #109 (the board's single-market event, db/075) and #110 (stale split by tier), worker `727ea954`. Owner checks: phone checklist all green, `e2e/betting.spec.ts` phone green. Read Nov 11 (CLAUDE.md §7, Chat 8 Phase 2): consensus 16:15 Chicago Nov 10 claimed 8, stale 10 (books 0, espn 10); 10:15 Nov 11 claimed 1, stale 17 (books 0, espn 17); credits by header 474, then 471 left; the 09:30 full pull ok, `contract_misses=0`, parse misses 0, 0 429s, job peak 156 MB; the refresh 0 429s over 54 runs (Nov 10 evening runs capped at 300 calls, 21:45–02:00 UTC).
3. Correlation model for same-game legs (historical joint outcomes, Gaussian copula fallback).
   - [ ] A QB-passing-yards plus team-win pair prices above the naive product
   - **Phase 3 status (Nov 11): built, db/076 applied, db/077 written (not pasted), not merged** (`docs/correlation.md`; CLAUDE.md §7, Chat 8 Phase 3). Owner decisions Nov 11: Gaussian copula within a game (exact bivariate for 2, Monte Carlo 200k / 1M for 3+), games independent, a frozen rho table (nba-hub's measured NBA rows cited; owner priors elsewhere), impossible combos refused, nested rungs merged, Kalshi combo status. Player -> team from Kalshi's ids (NBA 122/122, NFL 212/212 players). Coverage, NBA main slices 91.0% measured; NHL 94.5% unmodeled. **The done-when pair on Sunday's KC at ATL, the shipped pricer on Kalshi's live mids: Penix 225+ pass yds + ATL win, naive 18.00%, fair 20.28%.** The box ticks after the merge, on the worker's own quote of a real Sunday pair and the owner's check.
   - **Nov 11: merged** (#113, `b48be80`; db/076, db/077; rho table .4, final for Phase 3). Worker readings: the first pull resolved teams on 6,679/6,686 props; a real 3-leg NBA MC quote answered 11.08 s after the request (compute 905 ms; RSS 158 MB, peak 158). Pending: the Sunday pair through the worker (Saturday's board), the owner's e2e and phone check.
4. Generator: Safer (3–5), Mid (6–10), Lotto (11–20); one-line reason per leg; every parlay committed to the ledger before games start.
   - [ ] Daily parlays generated on schedule; each tier tracked separately by sport

**Chat 8 close-out: DRAFT (2026-12-03), for the owner's review. Not closed.** This section separates what was verified from what is pending. Nothing pending is counted as passed.

*Phases, PRs and migrations*

| Phase | What | PRs (merge commits) | Migrations |
|---|---|---|---|
| 1 | The Kalshi board: every open sports market for 36 h, fees, combo limits | #97, #99, #100, #102, #103, #109, #165 | db/071, db/072, db/075 |
| 2 | Consensus engine: de-vig, tiers, edge net of fee, stale never claims | #106, #110 | db/073, db/074 |
| 3 | Same-game correlation: copula, rho table, combo quotes | #113, #116, #117 | db/076, db/077 |
| 3.5 A | Betting science audit (Step 0); edge claims tightened (espn never claims; books must pass four de-vig methods); the snapshot no longer times out | #118, #120, #121, #123 | db/078, db/080, db/081 |
| 3.5 B | The new /betting to the approved mock; team logos and colours | #119, #125, #127, #138 | db/079, db/082, db/083 |
| Step 1 | Measurements: M1 and M1b inconclusive under their frozen rules; M5 snapshots, export, drop and the frozen analysis | #130, #133, #135, #158, #168, #174, M5 record PR | db/084, db/102 |
| 4.1 | Parlay pre-registration stamped; three agents, disabled | #131 | db/085 |
| 4.2 | Candidates, strict re-quote, P1 rules 1–4 | #132 | — |
| 4.3 | Ticket search under pre-registration v2 | #134 | db/086 |
| 4.4 | The parlay agents (paper), shared slot re-quote | #137 | db/087 |
| P2.1 | Depth-first rebuild, 3 per game, `resolves_after`, the close with its age; cohort 2 | #146 | db/090 |
| Re-quote hardening | Per series at page 1,000; a lost slot pushes and fails; memory release; the window label | #147, #156, #159, #161 | — |
| 4.5 | The Parlays tab, the Record, the brief line, Wags; the day menu; live counts for unlinked games | #149, #150, #153 | db/091, db/092, db/095 |
| Extras | Props tab singles; "Bet $X to win $Y" | #151, #152, #154 | db/093, db/094 |

*Verified (with the source)*

- **Phases 1 and 2: GREEN** (owner, Nov 9 and Nov 10; boxes 1 and 2 above, CLAUDE.md §7).
- **Every migration from db/071 to db/095, plus db/102, is applied and verified** (CLAUDE.md, Current State, Migrations).
- **The parlay agents run on the worker.** Read via db_inspect, Dec 3 ~18:15 UTC, real agents only:

  | Agent | Tickets | First | Last | Resolved (hit / miss) | Void | Closes captured / missed |
  |---|---|---|---|---|---|---|
  | `parlay_safer` | 99 | 16:45 UTC Nov 21 | 16:45 UTC Dec 3 | 91 (33 / 56) | 0 | 89 / 5 |
  | `parlay_mid` | 79 | 16:45 UTC Nov 21 | 16:45 UTC Dec 3 | 71 (15 / 54) | 0 | 70 / 2 |
  | `parlay_lotto` | 84 | 16:45 UTC Nov 21 | 16:45 UTC Dec 3 | 77 (3 / 72) | 0 | 73 / 4 |

  Hit counts are reported, never as a headline (§8). The Record (db/091) shows each tier and cohort separately.
- **M5: P2.1 stays in every tier** (owner-reviewed Dec 3; `docs/betting_science_audit.md` §11).
- **Database after db/102:** 323.2 MiB (338,848,915 bytes), under 350.
- **The ESPN outage was traced (Dec 3).** ESPN answered 403 to Railway's addresses from 17:40 UTC Dec 2.
  - **Parlay effects:**
    - Kickoffs come from `kalshi_board_events.starts_at`, fixed at link time. Postponement re-reads and settlement are Kalshi-only.
    - Of the 24 tickets (201 legs) committed after 17:40 UTC Dec 2, 82 legs are on linked events, and 0 differ by more than 15 minutes from Kalshi's milestone.
    - The 14 legs that moved kickoff are all unlinked tennis: the Kalshi postponement path working.
  - **What broke:** Game Day, the brief's slate, live scores, new links, and the Parlays page's live counts on linked legs.
  - **The fix:** the Cloudflare passthrough (#176, merge `057e086`, 18:13:05 UTC Dec 3), worker `396a6982`.
    - **`sports_schedule` boot run, 18:13:50–18:14:09 UTC:** ok, all 14 leagues written. 102 ESPN calls through the proxy; 707 sent, 50 inserted, 142 updated. "Recovered: sports_schedule" pushed.
    - **`sports_live`:** ok, with 200s through the proxy (pga, wta) at 18:14:51 UTC.
    - **Not yet seen:** a live slate polled end to end through the proxy (tonight's games).

*Pending (not passed)*

- **The owner's first real Wags turn** since db/081 (the snapshot timeout).
- **The 4.5 checks:** the owner's phone checklist, and the e2e specs for the Parlays tab and the Record.
- **Phase 3:** the done-when pair through the worker on a real NFL Sunday; the owner's `e2e/betting-combo.spec.ts` and phone check; Phase 3 GREEN (owner). These were not re-read for this draft.
- **Phase 4 box ("each tier tracked separately by sport"):** the owner ticks it.
- **Watch item: 11 closes missed out of 243 attempted** (safer 5, mid 2, lotto 4). A rising missed-close rate is an outage (§10). The reasons were not read for this draft.
- **Carried to later:**
  - ~~the props archive weeks 1–5 move to Storage, after Dec 10 (owner, Nov 20)~~ done Dec 28 (db/109);
  - the board shrinks, parked until ~350 MiB;
  - **F1 and F2's January runner** (on or after 2027-01-20).

### Chat 9 — Slip Analyzer, Manual Entry, Live Bet Tracker

**Set up in this chat:** nothing new.

1. Slip Analyzer: screenshot in, legs run through the engine, weakest legs and swaps out.
   - [ ] A real Twitter parlay screenshot parses and returns per-leg probabilities
2. Manual Entry (PrizePicks and others) with confirm/edit, and the "I'm playing this" button.
   - [ ] Any slip becomes a tracked bet with stake and payout
3. Live Bet Tracker: stat vs line, leg status, live probability, push on hit and danger.
   - [ ] During a live game, a leg moves from on pace to hit with a push alert
4. Settlement: P/L history, model performance, Capital Tracker feed.
   - [ ] A settled slip shows in history and moves the paper bankroll

### Chat 10 — Crypto Long-Term Home and Core Paper Bot

**Set up in this chat:** Alpaca account and paper key pair (instant), CoinGecko Demo key. (Railway: the Oct 13 "moved to Hobby" was wrong, corrected Oct 20; the trial ended Oct 19; Free from Oct 20 until the owner funds Hobby, section 4.)

1. Long-Term Home: live prices, accumulation signals with reasoning, news strip.
   - [ ] BTC, ETH, SOL and XRP each show accumulate, hold or wait with a reason
2. Core bot on Alpaca paper: strategy, risk limits, on/off toggle, trade reasoning, learnings log.
   - [ ] The toggle stops the bot within one cycle; every trade shows its reasoning
3. Live switch: separate keys, typed confirmation, daily loss limit, kill switch.
   - [ ] A live-mode dry run is refused without live keys present

### Chat 11 — Memecoin Paper Bot

**Set up in this chat:** Jupiter developer key; GoPlus free key if RugCheck alone isn't enough.

1. DexScreener discovery, RugCheck and GoPlus screens, liquidity floor.
   - [ ] A known honeypot token is rejected with the reason logged
2. Paper trading on Jupiter quotes with slippage; same stats and learnings as the core bot.
   - [ ] Equity curve, win rate and drawdown render from real paper trades
3. Live mode as FOMO signals: push with the token and size, you execute, you log the fill.
   - [ ] A signal push opens a pre-filled fill log

### Chat 12 — Kalshi 15-Min BTC

**Set up in this chat:** nothing new; Kalshi and Coinbase market data are public.

1. Live BTC price, current `KXBTC15M` market, model call with confidence per window, committed before the window opens.
   - [ ] A call appears for every window and is locked before it starts
2. Entered and Exit logging, profit-only exit alerts, accuracy dashboard.
   - [ ] An exit alert fires only when the position is in profit

### Chat 13 — Integration, hardening, launch

**Set up in this chat:** only if you choose to go live: Alpaca live keys, Kalshi verification and an RSA API key for in-app combo quotes.

1. Morning Brief with every section live; Wags tested on cross-pillar questions.
   - [ ] The brief reads in under a minute and every section has real data
2. Capital Tracker wiring audit across bets and bots, paper and live.
3. Full end-to-end test (section 8), fixes, and the go-live checklist.
   - [ ] Every box in section 8's end-to-end test is ticked

**Board (owner, Nov 6):** an alert when the last push subscription goes inactive: a Home banner, and an email through healthchecks.io (a push can't reach a phone with no subscription). Why: on Nov 6 Apple retired the only subscription (410) at 14:30 UTC, and the 09:45 brief push then failed with nothing to tell the owner.

## 7. Risk register

The three most likely ways this build fails are silent worker death, data sources changing shape, and the betting pillar showing edges that aren't real. Each has a mitigation built into the plan, not bolted on later.

| Risk | Likelihood | Mitigation built into the plan |
| --- | --- | --- |
| Betting shows edges that don't exist | High without guardrails | Consensus engine, fees inside every edge, CLV and ROI tracked net of fees per tier and sport, no sport model used until it passes a pre-registered holdout |
| Kalshi sports access changes in Alabama | Medium | No state regulator action yet, but class actions are pending and two federal appeals courts ruled against Kalshi in 2026 ([status](https://wsn.com/prediction-markets/legal)). Venue adapter is pluggable so Polymarket US or a sportsbook can be added without touching the generator |
| Kalshi combo rules or pricing change | Medium | Combo eligibility read live from the API every run; leg cap never hard-coded; RFQ quote treated as the only real combo price |
| Kalshi market list flooded by auto-generated combo markets | Already happening | Read through the events tree and `/events/multivariate`, never the raw open-markets list ([note](https://apify.com/scrapebench/kalshi-polymarket-prediction-market-scraper)) |
| Kalshi API field or endpoint changes | Medium | Repo's fail-loud client plus a daily contract test against live response shapes; changelog checked each build chat |
| ESPN unofficial endpoints change or block | Medium | One `espn` adapter module, schema-validated responses, `job_health` alert on first failure, API-Sports fallback wired in Chat 7 |
| Live stats latency (30–90 s behind TV) | Certain | Leg status shows its data timestamp; danger alerts debounced; no live-betting suggestions built on stale stats |
| The Odds API free credits run out | High during NFL season | ESPN odds for mainlines, Odds API only for props, cached per slate, credit counter on the dashboard |
| Pinterest trial access stuck pending for weeks | High | Applied Oct 8; Lookbook ships on public board RSS feeds plus uploads, then switches to OAuth sync when approved |
| Supabase 500 MB cap | Medium within 6 months | Retention jobs, 384-dim embeddings, candle archive windowed (design needed, see §3), size alerts at 400 and 450 MB **(built)** |
| Supabase project pauses | Low | The heartbeat writes every minute **(built)** |
| Worker dies silently at 3 a.m. | **Mitigated (built, drilled)** | Railway restart policy and the repo's SIGTERM drain (seen working in Drill 2: clean shutdown on removal); worker health monitor; external watchdog pushes "Worker down" within 10 minutes; healthchecks.io emails if the watchdog stops; both drills passed Oct 8 |
| Railway usage creeps past the plan's credit | **High (mitigated by a weekly check)** | One consolidated worker; RSS on every job's log line and in `job_health`. The feed took the worker to about 130 MB (Oct 13), about 141 MB at rest by Oct 16–19: about $1.3–1.4/month of memory, past Free's $1 credit. On Free (from Oct 20) it lapses mid-month; the watchdog pushes "Worker down" and it needs a hand redeploy. **Decided (owner, Oct 20):** Free until the owner funds Hobby ($5), before the credit runs out; a weekly look at Railway's usage page, upgrade below $0.25 left. (The Oct 13 "moved to Hobby" entry was wrong: the account was still on the trial.) |
| Railway trial ends | **Happened ~20:06 UTC Oct 19** | Not closed Oct 13 as recorded (that entry was wrong). The trial ended and removed the worker; it was down ~23 h+ into Oct 20, the watchdog pushing every ~35 min. The owner switched to Free on Oct 20; redeploy waited on Railway's build outage (Oct 20). |
| Supabase clock skew ("JWT issued at future") | Low, observed | Skew inside Supabase (API gateway vs PostgREST), not the caller, so no client clock fix applies. Watchdog read retried once; persistent failure returns 503 and reports `/fail` to healthchecks |
| Vercel function time limits on Hobby | Medium | Nothing long-running on Vercel: AI generation, parsing and syncing happen on Railway, Vercel only reads and enqueues; watchdog has a hard time budget under 30 s |
| Claude API cost spike | Low | Spend limit in the Anthropic console, `ai_usage` logging, budget guard **(built)**, Batch API for summaries |
| Claude vision misreads a slip | Medium | Every parsed slip goes to a confirm/edit screen before it's saved; parse confidence shown per leg |
| Memecoin rug or honeypot | High in that market | Two independent checks (RugCheck and GoPlus) plus a liquidity floor before any paper entry; a failed check blocks entry |
| Paper fills too optimistic | High | Fills priced off real quotes with spread and slippage added; meme fills use Jupiter quotes for the actual size |
| Accidental live trade | Low, severe | Live keys only in a separate Railway environment, per-bot live flag requires typed confirmation, hard daily loss limit and kill switch |
| iPhone PWA push quirks | Medium | Push works only from the Home Screen app on iOS 16.4+; onboarding screen walks through Add to Home Screen; permission requested from a button tap **(built, proven)** |
| iOS evicts PWA storage | Medium | Nothing important stored on device; everything lives in Supabase |
| Windows PowerShell gotchas | Certain | Every command written for PowerShell 5.1 (`$env:` not `export`, `;` not `&&`, `python -m` everywhere); Python 3.12 via the official installer; repo's Dockerfile builds on Railway, not locally |
| Secrets leaking through tool output | Medium | Rule in CLAUDE.md §6; key generators write to env files without printing; the database password was rotated once after a leak into a session |
| Scope size (16 pillars, no MVP) | Certain | Dependency-ordered chats so finished pillars are usable daily while later ones are built; nothing deferred |

## 8. Testing plan

A pillar is done when three layers pass: automated tests, a live check on real data, and your phone test from the chat's checklist. Nothing moves forward on a claim made in a chat transcript; if it isn't in a test or on your screen, it isn't verified.

| Layer | What it covers | How it runs |
| --- | --- | --- |
| Invariant suite (`workers/tests/`) | Ledger rules, fees, edge math, risk limits, correlation math, paper/live separation, system jobs, push, AI budget guard | `..\venv\Scripts\python.exe -m unittest discover -s tests -t .` from `workers/` before and after every worker change |
| Live database suite (`workers/tests_live/`) | Migrations, triggers, RLS policies, views, read-only role | Same command on `tests_live`, after each migration is pasted |
| Contract tests | Real response shapes from Kalshi, ESPN, TMDB, Pinterest, DexScreener, Alpaca | Daily on Railway; a shape change alerts instead of silently returning nulls |
| Web tests | Pages render, auth blocks strangers, manifest and service worker, watchdog logic | Playwright from `apps/web` (`pnpm test:e2e`); owner suite with shell-only credentials |
| Lint gates | No raw colors or arbitrary values, WCAG AA contrast, secret key used only in the watchdog route | `pnpm lint` (`check:tokens`, `check:contrast`, secret-key check) |
| Monitoring drills | A failing job alerts and recovers; a killed worker alerts and recovers | Re-run after any change to the scheduler, health monitor or watchdog |
| Accuracy tracking | Parlay hit rate, ROI net of fees and CLV by tier and sport; bot P/L and drawdown; 15-min call accuracy | Dashboards built in the pillar's own chat, reported per agent, never blended |
| Phone check | One-handed use, push arrival, Home Screen install | Your checklist at the end of every phase |

### End-to-end test before calling the build done (Chat 13)

- [ ] Morning Brief arrives by push, opens in the PWA and every section has today's data
- [ ] Love three articles; the next day's feed ranks similar items higher
- [ ] Generate parlays, play one on paper, watch it in the Live Tracker, settle it, and see it in model stats and Capital Tracker
- [ ] Upload a slip screenshot from your camera roll; it parses, you confirm it, it tracks live
- [ ] Core and meme bots run 72 hours unattended with heartbeats green and no missed jobs
- [ ] A 15-min BTC call is logged before its window; an exit alert fires in profit only
- [ ] Share an Instagram image to the Lookbook; it's tagged and categorized
- [ ] Ask Wags "what should I focus on today" and "how's the model doing this month"; both answers cite real data
- [x] Kill a worker on purpose; you get a push within two missed cycles (first proven in Chat 1, Drill 2; re-run here)
- [ ] Log out; no page or API route returns your data

## 9. Environment setup checklist

Only three things happen before Chat 1. Every other account and key is set up inside the chat that first needs it (see "Set up in this chat" under each chat in section 6), and that chat's first prompt walks you through it.

**Start now: the only slow clock**

- [x] Pinterest: free business account, developer app, trial access requested (Personal API access, read scopes) on Oct 8. Placeholder website and privacy policy at `idctsims.github.io/valemont-legal`. **Status: trial access pending.**
- [ ] Make your Lookbook Pinterest boards public, so the RSS fallback works if approval is still pending

**Machine (PowerShell)**

- [x] Node 20 LTS or newer: `node -v` (Node 24)
- [x] Python 3.12 in the repo venv (matches the Dockerfile): `.\venv\Scripts\python.exe --version`
- [x] Git and the GitHub CLI: `git --version`; `gh auth status`
- [x] pnpm, Railway CLI, Vercel CLI: `npm install -g pnpm @railway/cli vercel`
- [x] Green baseline in the repo

**Cursor**

- [x] GitHub, Context7 and Memory MCPs connected. **Supabase MCP is not used for this repo** (it belongs to another account); inspection goes through `db_inspect.py`. Optional: move that MCP to per-project config in your other repos.
- [x] This plan saved as `docs/MASTER_PLAN.md` and the build brief as `docs/BUILD_BRIEF.md`
- [x] Design inspo screenshots provided in Chat 1

## 10. What needs your approval

Approved by Tsims on Oct 7, 2026: all six decisions below are locked. Chat 1 started from this plan.

- [x] Build on `valemont-agents` as a monorepo (section 1)
- [x] Betting runs on the market-consensus engine; the old NFL models stay research-only until a new model passes a pre-registered holdout (Read first, points 1–2)
- [x] Amend CLAUDE.md: paper by default, live only by an explicit per-bot flip with separate keys and hard limits (point 5)
- [x] Alpaca for the core bot; memecoin live mode as FOMO signals you execute by hand (point 6)
- [x] Pay for Railway Hobby and the Claude API (about $40–60/month); everything else free (section 4). **Amended Oct 8:** Railway stays on the Free plan until the worker outgrows its $1 credit; the Claude API starts at $5 prepaid with a $10 cap. **Amended Oct 9:** the cap is $20/month. ~~**Amended Oct 13:** Railway on Hobby (the feed worker rests at about 130 MB).~~ **Corrected Oct 20:** that switch never happened; the trial ended Oct 19, Free from Oct 20, and the plan (owner, Oct 20) is Free until the owner funds Hobby, upgrading below $0.25 left (weekly usage check).
- [x] Thirteen-chat sequence with Wags and the Morning Brief framework built in Chat 2 (section 6)

**Owner decisions still parked** (recorded in CLAUDE.md, not part of this build's critical path): go-live of the existing Kalshi roster (`db/013`), the `nfl_ml` commit-window question, the crypto research track review, and the weekly NFL props archive run every Tuesday (first: Oct 13, week 5).
