# My Bets (Kalshi connected) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A My Bets tab that lists every bet on the owner's Kalshi account with profit after fees, read by a view-only key.

**Architecture:** One GET-only signer reads fills, settlements and positions. The worker stores raw fills and settlements append-only, works each bet out in a pure Python module, and keeps one derived row per market. SQL readers only sum and list those rows; the page does no money arithmetic.

**Tech Stack:** Python 3.12, psycopg 3, `cryptography` (already present), Postgres, Next.js 16, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md` (owner-approved 2026-12-28)

## Global Constraints

- Key: scope exactly `["read"]`, else nothing is read. Variables `KALSHI_READ_KEY_ID`, `KALSHI_READ_PRIVATE_KEY`, Railway only. Never logged; the id as its last 4.
- Signable: `GET` on `/trade-api/v2` + `/api_keys`, `/portfolio/positions`, `/portfolio/fills`, `/portfolio/settlements`, `/historical/positions`, `/historical/fills`. Nothing else, no body, no general request function.
- No code or variables shared with `combo_signer.py`. `client.py` stays unsigned.
- All rows `mode='live'`. Nothing writes `commitments`, `parlay_placements` or an agent's record.
- SQL only in `core/ledger.py`. `Decimal` for money, never float. No Claude call, no new dependency.
- Migration `db/110`, pasted by the owner, with a rolled-back self-test. Plain copy, no jargon on the page.

## Decision that differs from the spec's table list

Spec §7 names `my_bet_positions`. Built instead: **`my_bets`**, one derived row per market (replaced in place), because worked examples are far easier to prove in Python than in SQL. Positions are read each run and used only for the check. `kalshi_account_state` (one row) carries the connection state the page shows.

## Review Focus

1. A bet partly sold, then settled: both amounts count, once (Task 2).
2. The same fill returned by the live and archive endpoints: stored once (Task 4, Task 3 unique id).
3. Fills older than the first page, or a run killed halfway through the first read: the next run still gets them all; the bookmark moves only after a complete read (Task 4).
4. A settlement arriving before its fills: shown as "check", never as pure profit (Task 2).
5. A market with no title, or a combo whose legs are gone: the bet still shows, by its ticker (Task 4, Task 5).

---

### Task 1: The view-only reader and its guard

**Files:** Create `workers/venues/kalshi/account_reader.py`, `workers/tests/test_account_reader.py`. Modify `workers/tests/test_kalshi_key_guard.py`, `CLAUDE.md` §1, `.env.example` (names only, "Railway only").

**Produces:**
```python
class AccountAuthError(AccountError): status: int        # 401/403
class AccountScopeError(AccountError)                    # scopes not exactly read, or unknown
class AccountReader:
    @classmethod
    def from_env(cls, env=None) -> "AccountReader | None"
    def check_scopes(self) -> None
    def fills(self, *, min_ts: int | None) -> Iterator[dict]          # all pages
    def settlements(self, *, min_ts: int | None) -> Iterator[dict]
    def positions(self, *, settled: bool = False) -> Iterator[dict]   # market_positions
    def archived_fills(self) -> Iterator[dict]
    def archived_positions(self) -> Iterator[dict]
```
Constructor takes `transport(url, headers) -> (status, body)` and `now_ms` for tests.

- [ ] Tests, red first: `_check` refuses `POST`, `DELETE`, `/portfolio/orders`, `/portfolio/balance`, `/portfolio/fills/x`, a query in the path; the signature verifies over `{ts}GET{path}` without the query, for Ed25519 and RSA-PSS; scopes `["read"]` pass and `["read","write"]`, `[]`, missing key, 403 each raise `AccountScopeError` before any portfolio call; another key's name never appears in logs; pages follow `cursor` and stop at 200 pages loudly; 429 retries with backoff then raises; 401 raises `AccountAuthError`; `repr` shows only the last 4.
- [ ] Guard test: the two new variables, the portfolio strings and signing are allowed only in `account_reader.py` and its test (signing also in `combo_signer.py`); `/orders` and `/communications` stay banned; `account_reader` contains neither `POST` as a method nor a `data=` argument.
- [ ] Implement; `tests/` green; commit.

### Task 2: The arithmetic

**Files:** Create `workers/venues/kalshi/bets.py`, `workers/tests/test_kalshi_bets.py`.

**Produces:**
```python
@dataclass(frozen=True)
class Fill: id: str; ticker: str; side: Literal["yes","no"]; count: Decimal; yes_price: Decimal; no_price: Decimal; fee: Decimal; at: datetime
@dataclass(frozen=True)
class Settlement: ticker: str; result: str; yes_count: Decimal; no_count: Decimal; revenue: Decimal; at: datetime
@dataclass(frozen=True)
class Bet: ticker; side; contracts; avg_price; staked; fees; got_back; realised; at_risk; to_win; status; opened_at; closed_at; check: str | None
def work_out(fills: Sequence[Fill], settlement: Settlement | None, position: Mapping | None) -> Bet
```
`side` is the direction of the fill. `staked` = cost of contracts bought + all fees. `status`: `open`, `sold`, `won`, `lost`, `settled` (scalar or both sides held).
Algorithm: walk fills by `(at, id)`; a fill opposite to what is held first closes `min(count, held)` at the held side's own price from that fill (`got_back += n * held_price`), then opens the rest.

- [ ] Tests, red first, exact figures:
  - buy 10 YES at 0.40, fee 0.17, settles yes, revenue 10: staked 4.17, back 10, profit 5.83, `won`.
  - same, settles no: profit −4.17, `lost`.
  - buy 10 NO at 0.60, sold via a YES fill at yes 0.30 / no 0.70: staked 6.00 + fees, back 7.00, `sold`, `closed_at` the sale.
  - buy 10 at 0.40, sell 4 at 0.60, 6 settle yes: back 2.40 + 6.00.
  - hold 5 YES, 8 NO-direction: closes 5, opens 3 NO.
  - scalar revenue 3.70 counts 3.70, `settled`; postponed at 0.50 likewise.
  - partly sold and open: `realised` set, no `closed_at`, `at_risk` is the cost of what remains plus its share of fees.
  - settlement with no fills, counts that differ, or position/fee/realised differing by more than 0.01: `check` says which.
- [ ] Implement; green; commit.

### Task 3: db/110

**Files:** Create `db/110_my_bets.sql`, `workers/tests_live/test_my_bets_sql.py`.

**Produces:**
- `my_bet_fills` (`fill_id` PK, ticker, side, count, yes_price, no_price, fee, filled_at, mode, is_test, created_at) and `my_bet_settlements` (`ticker` PK, result, counts, revenue, settled_at, raw numbers): append-only, TRUNCATE-guarded.
- `my_bet_markets` (`ticker` PK, title, side labels, event, starts_at, `legs` jsonb, `misses_allowed` NULL = unknown, `combo` bool): written once.
- `my_bets`: Task 2's `Bet` columns, `ticker` PK, `source` default `'kalshi'`.
- `kalshi_account_state`: one row; `status` in `not_connected|connected|refused|failed`, `detail`, `read_at`, `fills_from`, `settlements_from`, `backfilled_at`.
- `my_bets_page(p_tests boolean, p_limit int)` → jsonb `{state, totals:{week,month,all:{profit,staked,back,fees,settled,won}}, open:[…], at_risk, days:[{d, profit, bets:[…]}], checks, more}`. Week starts Monday, Chicago. Each bet carries its legs and `ticket` `{id, tier, day}` matched through `kalshi_combo_links.combo_market_ticker`.
- `my_bets_placed(p_ids bigint[])` → the ticket ids with a matching bet. `ctx_my_bets()`; provider `my_bets`, sort 54, not a brief section. `add_test_my_bets(p_marker text)`.
- Access: RLS owner read; web no writes; anon nothing; `valemont_readonly` SELECT and the readers.

- [ ] Write with the self-test; run on a scratch PG 17 with production's schema: passes, passes re-pasted; mutate each guard, sum and boundary, each red.
- [ ] `tests_live` class on the scratch copy; time the reader with 2,000 rows (under 200 ms); commit. Hand the owner the paste.

### Task 4: The job

**Files:** Create `workers/venues/kalshi/account_job.py`, `workers/tests/test_account_job.py`. Modify `workers/core/ledger.py` (append a My Bets section), `workers/core/system_jobs.py`.

**Consumes:** Tasks 1–3. **Produces:** `account_job() -> str` (the health note); `SystemJob("kalshi_account", 300, …, start_delay_s=120)`.

Order in one run: no key → state `not_connected`, note "key not set", ok. Scopes at boot and once a Chicago day. Fills and settlements since the bookmark less one hour (first run: archive too). Describe new tickers through the public client. Recompute every touched and open bet, write changed rows. Bookmark last. Combos on tests never call Kalshi.

- [ ] Tests, red first (fake reader and stub ledger): each Review Focus line 2, 3, 5; a second identical run writes nothing; a scope or auth refusal sets `refused`, "Kalshi key refused", and raises; a network failure sets `failed`, keeps old data and raises; the note carries counts and mismatches, never amounts.
- [ ] Implement; `tests/` in parallel parts; commit.

### Task 5: The page

**Files:** Create `apps/web/src/lib/betting/my-bets.ts` (types, parse, words), `my-bets-data.ts` (loader), `apps/web/src/app/(app)/betting/mybets/page.tsx`, `apps/web/src/components/betting/my-bets-view.tsx`, `e2e/my-bets-unit.spec.ts`, `e2e/my-bets.spec.ts`. Modify `betting-nav.tsx`, `parlay-data.ts` (`loadPlacedIds` adds `my_bets_placed`).

- [ ] Unit tests first: parsing the reader's JSON; `−$3.00` and `+$21.20`; each state's sentence; a bet with no title shows its ticker; a combo with unknown misses says "legs to win: unknown".
- [ ] Build to the spec's sketch, with the existing tokens; five tabs must fit 390 px without sideways page scroll.
- [ ] `pnpm lint`, `tsc`, `test:unit`, build and logged-out e2e; owner spec covers list, details, week/month/all and the "check" mark. Commit.

### Task 6: Ship

- [ ] Self-review the whole branch, then `tests/` and metered `tests_live` in three parts after the paste; record db/110 in CLAUDE.md and MASTER_PLAN.
- [ ] PR; merge outside 10:33–10:45 and 16:33–16:45 Chicago with the owner's go.
- [ ] Owner makes the key (spec §10). Read back: scopes, counts, mismatches; the three "not verified" items in spec §8; the owner compares with the app.
