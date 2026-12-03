# Open a Parlay on Kalshi Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Open on Kalshi" on every generated parlay ticket's Details sheet: the worker finds or creates the exact combo through a `write::trade`-only key and the page links to it, with a per-leg Kalshi checklist always shown beside it.

**Architecture:** The db/076/094 request pattern. The web inserts a `kalshi_combo_links` row, and its trigger queues one `kalshi_combo_link` job. The worker matches a collection from Kalshi's public collection list, records the call, and signs exactly one kind of request through a single-purpose signer. It then settles the row with the combo's URL. The checklist is pure web, built from the tickers the Details sheet already has.

**Tech Stack:** Python 3.12, psycopg 3, `cryptography` (Ed25519), stdlib `unittest`; Postgres migration pasted by hand; Next.js 16 server actions, Playwright unit specs.

**Spec:** `docs/superpowers/specs/2026-12-03-kalshi-combo-link-design.md`

## Global Constraints

- The key's scope is `write::trade` only, the key is Ed25519, and it lives on Railway only. Variables: `KALSHI_COMBO_KEY_ID`, `KALSHI_COMBO_PRIVATE_KEY`. Never in Vercel, the repo or the root `.env`, and never printed: log at most the key id's last 4 characters.
- The only signed request anywhere: `POST /trade-api/v2/multivariate_event_collections/{collection}`, where the collection matches `^[A-Z0-9_-]+$`. Host `https://external-api.kalshi.com`.
- Never an order, RFQ, quote, position or balance call. No code names `/portfolio`, `/orders` or `/communications` as a Kalshi path.
- Nothing changes a commitment, its legs, prices or scores (CLAUDE.md §2).
- A combo is created only when the owner taps; there is no bulk creation.
- At most 20 link requests in any 10 minutes per owner (db/077's limit).
- A test ticket (`is_test`) never reaches Kalshi: it settles `refused` "test ticket: Kalshi is not called".
- Migration `db/104`, paste-by-hand, with no BEGIN/COMMIT and a rolled-back self-test DO block (CLAUDE.md §5). No shared reader function changes, so the §5 timing rule does not apply. If one does change, the rule applies.
- Kalshi signature: `base64(Ed25519.sign(f"{timestamp_ms}{METHOD}{path}"))`, where the path includes `/trade-api/v2` and no query. Headers: `KALSHI-ACCESS-KEY`, `KALSHI-ACCESS-TIMESTAMP`, `KALSHI-ACCESS-SIGNATURE`.
- Combo URL: `https://kalshi.com/markets/{series}/{series}/{event}`, all lower-case, where `series` is the event ticker before its first `-`. This is the same form as `slate.ts` `kalshiUrl`.
- PowerShell 5.1 only. Run Python as `..\venv\Scripts\python.exe` from `workers/`. Commit with `git commit -F <file>`.

**Refinement of spec §5.3 (decided here; tell the owner):** each `kalshi_signed_calls` row is written and committed **before** the request is signed. A crash between the call and the settle therefore cannot leave an unrecorded call. The HTTP result goes on the link row.

## Review Focus

1. **Double tap or two devices:** both taps resolve to the same link row. There is never a second queued row and never a second Kalshi call. Covered in Task 1 by a unique index and in Task 5 by a read-back on conflict.
2. **The browser blocks a new tab opened after a wait (iOS):** the answered link is shown as a plain link for the owner's next tap, never a `window.open` after polling (Task 5).
3. **The key is pasted with literal `\n` instead of line breaks, or as base64:** the signer accepts PEM with real newlines, PEM with literal `\n`, or base64 of the PEM. Anything else is refused with "KALSHI_COMBO_PRIVATE_KEY is not an Ed25519 key" (Task 2).
4. **The key is missing, revoked or wrong:**
   - missing settles `refused` "Kalshi key not set" with no signed call;
   - 401 or 403 settles `failed` "key revoked or invalid";
   - in every case the checklist still renders (Tasks 4 and 5).
5. **A ticket no collection accepts:** a cross-sport Lotto ticket, a NO leg on a YES-only event, or too many legs from one event. Each settles `refused` with that reason and makes no signed call (Task 4).

---

### Task 1: db/104, the link requests and the signed-call record

**Files:**
- Create: `db/104_kalshi_combo_links.sql`
- Create: `workers/tests_live/test_combo_link_sql.py`

**Interfaces:**
- Produces:
  - **Table `kalshi_combo_links`:** `id`, `owner_id` (default `auth.uid()`), `commitment_id` (FK commitments), `status` (queued | answered | refused | failed), `reason`, `http_status`, `error_code`, `collection_ticker`, `combo_event_ticker`, `combo_market_ticker`, `url`, `is_test`, `created_at`, `settled_at`.
  - **Table `kalshi_signed_calls`:** `id`, `link_id` (FK), `method`, `path`, `is_test`, `created_at`.
  - **Trigger:** an insert queues one `job_queue` row of kind `kalshi_combo_link`, payload `{"link_id": <id>}`.
  - **Table `parlay_placements`** (spec §5.4): `id`, `owner_id` (default `auth.uid()`), `commitment_id` (FK), `placed` boolean, `stake` numeric(10,2) NULL, `payout` numeric(12,2) NULL, `mode` text NOT NULL DEFAULT 'live' CHECK in ('paper','live'), `after_start` boolean (set by trigger), `is_test` (from the agent), `created_at`.

- [ ] **Step 1: Write the failing live tests.** Model them on `tests_live/test_payout_sql.py`, with every case in one rolled-back transaction, using a test parlay commitment for `_e2e_parlays` (agent 18; see how `test_parlays_page_sql.py` makes one). Tests:
  - `test_insert_is_forced_queued_and_queues_one_job`: an insert claiming `status='answered'` reads back `queued`. Exactly one `job_queue` row has kind `kalshi_combo_link` and `payload->>'link_id'` equal to the id.
  - `test_one_open_or_answered_row_per_commitment`: a second insert for the same commitment while one is queued raises `unique_violation`. After the first settles `failed`, a new insert succeeds.
  - `test_only_parlay_commitments`: a commitment from a non-parlay agent raises with the message `kalshi_combo_links: not a parlay ticket`.
  - `test_is_test_comes_from_the_agent`: a test parlay commitment gives `is_test = true` whatever the insert says.
  - `test_settles_once`:
    - `answered` needs `url`, `combo_event_ticker`, `combo_market_ticker` and `collection_ticker`;
    - `refused` and `failed` need `reason`;
    - a settled row refuses any further UPDATE;
    - DELETE and TRUNCATE are refused.
  - `test_rate_limit_20_in_10_minutes`: the 21st insert in 10 minutes raises, naming when the next slot frees.
  - `test_signed_calls_append_only_and_path_checked`:
    - an insert with method `GET` raises;
    - so does an insert with path `/trade-api/v2/portfolio/orders`;
    - a valid row reads back;
    - UPDATE, DELETE and TRUNCATE are refused.
  - `test_grants`:
    - anon: nothing on either table;
    - authenticated: SELECT and INSERT on links, SELECT only on calls, and no UPDATE on either;
    - `valemont_readonly`: SELECT on both.
  - `test_placements`:
    - a placed row with stake 5 and payout 40 reads back with `mode='live'`, `is_test` from the agent and `after_start` false (first kickoff in the future);
    - stake 0, stake 10,000.01 and payout <= stake each raise;
    - an undo (`placed=false`) with a stake raises; without one it reads back;
    - a non-parlay commitment raises `parlay_placements: not a parlay ticket`;
    - a ticket whose first kickoff has passed gets `after_start` true, whatever the insert says;
    - UPDATE, DELETE and TRUNCATE are refused;
    - grants: anon nothing; authenticated SELECT and INSERT, no UPDATE; readonly SELECT.

- [ ] **Step 2: Run them; expect a skip** ("migration unpasted"), the `tests_live` convention.
  Run: `..\venv\Scripts\python.exe -m unittest -v tests_live.test_combo_link_sql`

- [ ] **Step 3: Write `db/104_kalshi_combo_links.sql`.**
  - **Guard:** a BEFORE INSERT/UPDATE guard in the shape of `payout_requests_guard`.
  - **Who may insert:** the commitment's agent must pass `public.parlay_agent_ok(slug, is_test, true)`.
  - **One open row per commitment:** a partial unique index on `(commitment_id) WHERE status IN ('queued','answered')`.
  - **Rate limit:** the db/077 per-owner advisory lock plus a 20-in-10-minutes check.
  - **Path check on `kalshi_signed_calls`:**
    - `method = 'POST'`;
    - `path ~ '^/trade-api/v2/multivariate_event_collections/[A-Z0-9_-]+$'`;
    - the table uses `reject_mutation` and `reject_truncate`.
  - **RLS:** owner read on both tables, and owner insert on links only.
  - **`parlay_placements`:** a BEFORE INSERT stamp sets `is_test` from the agent, `after_start` from `now() >= ` the ticket's first kickoff (read the earliest of `commitments.payload->'kickoffs'`, else `closes_at`; check which the parlay commitments carry first), forces `created_at = now()`, refuses a non-parlay commitment; CHECKs for the money bounds and the undo shape; `reject_mutation`, `reject_truncate`; RLS owner read and insert.
  - **Self-test:** a self-test DO block ending `RAISE EXCEPTION 'selftest-rollback'`, as in db/094.

- [ ] **Step 4: Dry-run on scratch PG 17** (memory: scratch-postgres-start).
  - Check that the file passes as one transaction and again on a re-paste.
  - Run at least 15 mutations (drop each CHECK, the unique index, the rate limit, the path regex, each grant); each must turn the self-test or `tests_live.test_combo_link_sql` red.
  - Check every INSERT tuple against its column list.

- [ ] **Step 5: Commit, then hand the file to the owner to paste. Verify via `db_inspect`:**
  - the log row;
  - RLS and policies;
  - grants;
  - function bodies identical to the file's (md5, CRs removed).

  Then run `tests_live.test_combo_link_sql` on production; expect 8/8. Record the migration in CLAUDE.md and MASTER_PLAN in their own commit ("Next new file: db/105").

### Task 2: The single-purpose signer

**Files:**
- Create: `workers/venues/kalshi/combo_signer.py`
- Create: `workers/tests/test_combo_signer.py`
- Modify: `workers/requirements.txt` (add `cryptography==50.0.2`, today a transitive dependency of pywebpush)

**Interfaces:**
- Produces, in `combo_signer.py`:
  - Data types:
    - `ComboLeg(market_ticker: str, event_ticker: str, side: Literal["yes","no"])`, a frozen dataclass;
    - `ComboAnswer(event_ticker: str, market_ticker: str)`.
  - Errors:
    - `ComboRefused(Exception)`, with `.status: int` and `.code: str` (Kalshi's error code);
    - `ComboAuthError(Exception)`, raised on 401 or 403;
    - `ComboError(Exception)`, for anything else.
  - `ComboSigner.from_env(env: Mapping[str,str] = os.environ) -> ComboSigner | None`: returns None when either variable is unset.
  - `ComboSigner.create_combo(collection: str, legs: Sequence[ComboLeg], *, record: Callable[[str, str], None], transport: Transport | None = None, now_ms: Callable[[], int] = ...) -> ComboAnswer`
  - No other public name. `__all__` lists exactly these.

- [ ] **Step 1: Write the failing tests** in `test_combo_signer.py`. Generate the Ed25519 key in the test; no network is used.
  - `test_signature_verifies_with_the_public_key`: the sent `KALSHI-ACCESS-SIGNATURE` verifies over `f"{ts}POST/trade-api/v2/multivariate_event_collections/KXMVETEST"`.
  - `test_body_is_selected_markets`: the JSON body is `{"selected_markets": [{"market_ticker", "event_ticker", "side"}...]}` in leg order.
  - `test_record_runs_before_signing_and_a_failing_record_sends_nothing`: `record` gets `("POST", path)` before the transport is called. If `record` raises, the transport is never called.
  - `test_refuses_bad_collection_before_signing`: `"kxmve"`, `"../portfolio"` and `"A/B"` each raise `ValueError`, with no record and no transport call.
  - `test_private_request_refuses_any_other_method_or_path`: the internal guard `_check(method, path)` raises for `GET`, `DELETE`, `/trade-api/v2/portfolio/orders` and `/trade-api/v2/multivariate_event_collections` (no ticker).
  - `test_key_formats`: PEM with real newlines, PEM with literal `\n`, and base64 of the PEM all load. An RSA PEM raises `ValueError("KALSHI_COMBO_PRIVATE_KEY is not an Ed25519 key")`.
  - `test_from_env_none_when_unset`.
  - `test_status_mapping`:
    - 200 with `{"event_ticker","market_ticker"}` returns `ComboAnswer`;
    - 400 with `{"error":{"code":"invalid_market_combination"}}` raises `ComboRefused(400,"invalid_market_combination")`;
    - 429 raises `ComboRefused(429,"too_many_requests")`;
    - 401 and 403 raise `ComboAuthError`;
    - 500 or a timeout raises `ComboError`.
  - `test_secret_never_in_repr_or_logs`: `repr(signer)` and the captured log output contain neither the PEM nor the full key id.

- [ ] **Step 2: Run; expect an ImportError.** Run: `..\venv\Scripts\python.exe -m unittest tests.test_combo_signer`

- [ ] **Step 3: Implement `combo_signer.py`.**
  - The transport follows `client.py`'s injectable pattern (urllib); a 15 s timeout; no retry, since the owner retaps.
  - The module docstring states §1's exception and the safeguards (spec §6).

- [ ] **Step 4: Run; expect PASS.** Then run the whole of `tests/` and expect it green.

- [ ] **Step 5: Commit.**

### Task 3: Build-breaking guard tests

**Files:**
- Create: `workers/tests/test_kalshi_key_guard.py`

**Interfaces:** consumes the file paths only.

- [ ] **Step 1: Write the tests.** Each scans the repo through `core.paths.REPO_ROOT`, skipping `venv`, `node_modules`, `.next`, `__pycache__` and `reference`:
  - `test_key_variables_read_only_in_the_signer`: `KALSHI_COMBO_KEY_ID` and `KALSHI_COMBO_PRIVATE_KEY` appear in no `.py`, `.ts`, `.tsx` or `.mjs` file except `combo_signer.py` and this test.
  - `test_no_order_or_portfolio_path_in_code`: none of `"/portfolio"`, `"/orders"` or `"/communications"` appears in a `.py`, `.ts` or `.tsx` file under `workers/` or `apps/web/src/`, except this test.
  - `test_only_the_signer_signs`: `KALSHI-ACCESS-SIGNATURE` and `Ed25519PrivateKey` appear only in `combo_signer.py` and `test_combo_signer.py`.
  - `test_read_client_stays_unauthenticated`: `venues/kalshi/client.py` imports nothing from `combo_signer`.

- [ ] **Step 2: Run them.** Expect PASS on this tree (verified 2026-12-03: no banned string today).
- [ ] **Step 3: Prove each test bites.** Add a scratch line naming `/portfolio` to a temp `.py` under `workers/`, expect red, then remove it. Do the same for the key name in a second file.
- [ ] **Step 4: Commit.**

### Task 4: The worker job

**Files:**
- Create: `workers/consensus/combo_link.py` (pure: collection choice, URL)
- Create: `workers/consensus/combo_link_job.py`
- Modify: `workers/core/ledger.py` (beside the `BUILD_PAYOUT_KIND` block)
- Modify: `workers/core/system_jobs.py` (job docs table, the `KALSHI_COMBO_LINK` SystemJob, the queue handler map beside `ledger.BUILD_PAYOUT_KIND`)
- Create: `workers/tests/test_combo_link.py`, `workers/tests/test_combo_link_job.py`
- Modify: `workers/tests/test_system_jobs.py` (the new kind is registered)

**Interfaces:**
- Consumes: Task 1's tables and Task 2's `ComboSigner`, `ComboLeg`, `ComboAnswer` and its errors. Also `KalshiClient.get(path, **params)`.
- Produces:
  - **In `combo_link.py`:**
    - `kalshi_url(event_ticker: str) -> str`
    - `pick_collection(collections: Sequence[Mapping[str, Any]], legs: Sequence[ComboLeg]) -> tuple[str | None, str | None]`, returning (collection ticker, refusal reason).
  - **In `ledger.py`:**
    - `KALSHI_COMBO_LINK_KIND = "kalshi_combo_link"`
    - `combo_link_request(link_id) -> ComboLinkRequest | None`, where `ComboLinkRequest(id: int, status: str, is_test: bool, legs: list[dict[str, str]])` is read from `commitments.payload->'legs'` (keys `market_ticker`, `event_ticker`, `side`). Core does not import venue types; the job turns the dicts into `ComboLeg`s.
    - `combo_link_record_call(link_id, method, path, is_test) -> None`, in its own committed transaction.
    - `combo_link_answer(link_id, *, collection, event, market, url, http_status) -> None`
    - `combo_link_settle(link_id, status, reason, *, http_status=None, error_code=None) -> bool`
  - **In `combo_link_job.py`:** `link_job(payload: Mapping[str, Any], *, signer_factory=ComboSigner.from_env, client=None) -> LinkRun`, where `LinkRun` carries a `job_note`.

- [ ] **Step 1: Read the collection list's real field names.** This is public and needs no key: `KalshiClient().get("/multivariate_event_collections", status="open", limit=5)`, printing the keys of one collection and of one associated event only.
  - Expected fields: `collection_ticker`, `associated_events[{ticker, is_yes_only, size_max, size_min}]`, and collection-level `size_min` / `size_max`.
  - Save a trimmed fixture (tickers and those fields only) to `workers/tests/fixtures/mve_collections.json`.
  - If the names differ, use the real ones everywhere below.
- [ ] **Step 2: Write the failing pure tests** (`test_combo_link.py`):
  - `kalshi_url("KXMVESPORTSMULTIGAMEEXTENDED-S2025FF28EE26947")` equals `https://kalshi.com/markets/kxmvesportsmultigameextended/kxmvesportsmultigameextended/kxmvesportsmultigameextended-s2025ff28ee26947`.
  - On the fixture:
    - legs all in one collection's events return that ticker;
    - a leg event in no collection returns `(None, "no Kalshi combo collection takes these legs")`;
    - a NO leg on an `is_yes_only` event returns `(None, "<event>: YES only in a combo")`;
    - legs beyond the collection `size_max` or an event's `size_max` return `(None, "too many legs for one Kalshi combo")`;
    - two qualifying collections return the lexically first (determinism).
- [ ] **Step 3: Write the failing job tests** (`test_combo_link_job.py`), with a fake signer, the stub ledger and a fake client:
  - `test_answered`: one `record` call, then settle `answered` with the URL from `kalshi_url(answer.event_ticker)`.
  - `test_test_ticket_never_calls_kalshi`: `is_test` gives refused "test ticket: Kalshi is not called", with no record and no signer.
  - `test_key_not_set`: `signer_factory` returning None gives refused "Kalshi key not set", with no record.
  - `test_no_collection`: refused with `pick_collection`'s reason, and no record.
  - `test_kalshi_refusal`: `ComboRefused(400, "conflicting_leg_outcomes")` gives refused `"Kalshi: conflicting_leg_outcomes"`, `http_status` 400, `error_code` set.
  - `test_auth`: `ComboAuthError` gives failed "key revoked or invalid", and the job does not raise (it is not a worker fault).
  - `test_error_raises`: `ComboError` settles failed with the message, then re-raises.
  - `test_already_settled_is_a_noop`: a row that is not `queued` gives no calls.
  - `test_collections_cached_per_chicago_day`: two jobs on the same Chicago date make one client read.
- [ ] **Step 4: Run; expect failures.** Implement the two modules and the ledger functions (all SQL in `ledger.py`), then register the job (`SystemJob("kalshi_combo_link", 366 days, ..., scheduled=False)` and the handler map entry).
- [ ] **Step 5: Run `tests/`; expect green.** Run `tests_live.test_combo_link_sql` with a worker-side test: a test link row through the real ledger functions settles `refused` "test ticket…", with 0 rows in `kalshi_signed_calls`.
- [ ] **Step 6: Commit.**

### Task 5: The Details sheet: Open on Kalshi and the leg checklist

**Files:**
- Create: `apps/web/src/lib/betting/kalshi-link.ts`
- Modify: `apps/web/src/lib/betting/data.ts` (beside the `payout_requests` functions)
- Modify: `apps/web/src/app/(app)/betting/parlays/actions.ts`
- Modify: `apps/web/src/components/betting/parlay-details.tsx`
- Create: `apps/web/e2e/kalshi-link-unit.spec.ts`
- Create: `apps/web/e2e/parlays-kalshi.spec.ts` (owner, phone)

**Interfaces:**
- Consumes: `kalshi_combo_links` (Task 1). The Details payload's legs already carry `m`, `side`, `e` and `label` (db/091 `parlay_ticket`). Also `kalshiUrl(series, ticker)` from `lib/gameday/slate.ts`.
- Produces:
  - `seriesOf(eventTicker: string): string`
  - `legKalshiUrl(eventTicker: string): string`
  - `type KalshiLink = { id: number; status: "queued"|"answered"|"refused"|"failed"; url?: string; reason?: string }`
  - The server actions `requestKalshiLink(commitmentId: number): Promise<ActionResult<{ link: KalshiLink }>>` and `pollKalshiLink(linkId: number): Promise<ActionResult<{ link: KalshiLink }>>`.

- [ ] **Step 1: Write the failing unit spec** (`kalshi-link-unit.spec.ts`):
  - `seriesOf("KXNBAGAME-26DEC03LALBOS") === "KXNBAGAME"`;
  - `legKalshiUrl` gives `https://kalshi.com/markets/kxnbagame/kxnbagame/kxnbagame-26dec03lalbos`;
  - a ticker with no `-` gives itself as the series.
- [ ] **Step 2: Implement `kalshi-link.ts`.** Run `pnpm test:unit`; expect PASS.
- [ ] **Step 3: Implement the data and action functions.**
  - `requestKalshiLink` first reads the latest row for the commitment. If one is answered or queued it returns it; otherwise it inserts.
  - On `unique_violation` it reads the row back.
  - A guard refusal (rate limit, not a parlay) returns its message through `Refusal`.
  - Test tickets insert with `is_test` from the page's test mode, which is the existing pattern.
- [ ] **Step 4: Change `parlay-details.tsx`.** Under the existing "Copy legs to the slip":
  - **The button:** "Get Kalshi link". While the row is queued it shows "Finding the combo on Kalshi…" and polls `pollKalshiLink` every 2 s for at most 60 s.
  - **Answered:** a plain anchor "Open on Kalshi ↗" (`target="_blank" rel="noopener noreferrer"`), never a `window.open` after the wait.
  - **Refused or failed:** the reason, plus "Try again" (failed only).
  - **The checklist, always rendered:** "Or build it on Kalshi leg by leg". Each leg shows YES/NO, its label, and an anchor to `legKalshiUrl(leg.e)`.
  - **Placed on Kalshi** (spec §5.4): "I placed this on Kalshi" opens two optional boxes, "Stake $" and "Payout if it hits $" (the total Kalshi shows, stake included), and Save, through a server action `markPlaced(commitmentId, stake?, payout?)` that inserts a `parlay_placements` row. Once the latest row is placed, the checklist and the link button fold away and the sheet shows "Placed on Kalshi · $5.00 to pay $40.00" (or "Placed on Kalshi" with no amounts) and a "Not placed" button (`markNotPlaced(commitmentId)`, an undo row). A mark made after the first kickoff also reads "marked after start".
  - **The Parlays card:** a "Placed" tag on each ticket whose latest placement is placed. Read `parlay_placements` for the day's ticket ids in one query beside `parlay_day` (no change to `parlay_day`).
  - Tokens only (`pnpm lint` runs `check:tokens`).
- [ ] **Step 5: Write the owner spec** `parlays-kalshi.spec.ts`. On a test parlay ticket:
  - the checklist lists every leg with a kalshi.com link;
  - "Get Kalshi link" ends in the test refusal "test ticket: Kalshi is not called";
  - "I placed this on Kalshi" with $5 and $40 hides the checklist and shows "Placed on Kalshi · $5.00 to pay $40.00", the card shows "Placed", and "Not placed" brings the checklist back;
  - payout $4 with stake $5 is refused with a readable message.
- [ ] **Step 6: Run the checks.**
  - `pnpm lint` and `pnpm exec tsc --noEmit`: clean.
  - `pnpm test:unit`: green.
  - Logged-out e2e: green.
  - Hand the owner spec to the owner in the Read-Host form (CLAUDE.md §6), with its own `--output` folder.
- [ ] **Step 7: Commit.**

### Task 6: §1 exception, docs, merge gate

**Files:**
- Modify: `CLAUDE.md` §1 (the exception), §7 (the build-order line)
- Modify: `.env.example` (both names, commented "Railway only: never set here")
- Modify: `docs/superpowers/specs/2026-12-03-kalshi-combo-link-design.md` (the §5.3 refinement)

- [ ] **Step 1: Add to CLAUDE.md §1, under "Never automated":**
  > **One exception, combo links (owner, 2026-12-03):** one Kalshi key, scope `write::trade` only, Ed25519, on Railway only, used solely by `venues/kalshi/combo_signer.py` to create or find a combo market for a parlay ticket the owner tapped. It never places, quotes or reads an order. `tests/test_kalshi_key_guard.py` and `kalshi_signed_calls` (db/104) enforce and record it. The owner revokes it on kalshi.com.
- [ ] **Step 2: Run the gate from `workers/`.**
  - `tests/` must be green.
  - `..\venv\Scripts\python.exe -m scripts.tests_live_metered` must show 0 failures, every skip named, and under ~10 MB.
  - The web checks as in Task 5.
- [ ] **Step 3: Commit, push, and open the PR.** The PR body lists the owner steps:
  1. after the merge, paste the two Railway variables;
  2. delete the key file;
  3. tap a real ticket;
  4. confirm the Kalshi page shows the combo with a buy option.

  The PR is merged with a merge commit, by the owner.
- [ ] **Step 4: After the deploy, read and record via `db_inspect`:**
  - `job_health` `kalshi_combo_link` is registered;
  - after the owner's first tap, the link row is answered, with one `kalshi_signed_calls` row;
  - the owner's word that the page opened the right combo is recorded as theirs, not verified here.
