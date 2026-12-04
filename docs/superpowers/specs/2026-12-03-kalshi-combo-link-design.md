# Open a generated parlay on Kalshi — design

Status: **draft for the owner's approval** (2026-12-03). Nothing is built.

## 1. Intent

Each generated parlay ticket on the Parlays page gets a way to open it on
Kalshi as one combo, so the owner reviews it there and taps buy by hand. Why:
building a 4–8 leg combo leg by leg in the Kalshi app is slow and easy to get
wrong. The app still never places a bet (CLAUDE.md §1): it hands the owner a
page, and the owner decides.

## 2. Goals, non-goals, anti-goals

- **Goals**
  - G1. "Open on Kalshi" on every parlay ticket (Safer, Mid, Lotto,
    Lotto cross-sport): one tap, Kalshi's combo page for exactly that ticket's
    legs and sides.
  - G2. A leg checklist on every ticket, always shown: each leg's side, label
    and a link to its Kalshi event page, so the owner can build the combo by
    hand when G1 fails or the key is off.
- **Non-goals**
  - Placing, sizing or quoting an order. No RFQ, no fill, no position read.
  - The Combo builder on `/betting` and "Bet $X to win $Y" tickets. Same
    mechanism could serve them later; not in this build.
  - Recording what the owner did on Kalshi (manual fill logging is Chat 9).
- **Anti-goals (a failure even if it works)**
  - Any code path that can sign a Kalshi request other than combo creation.
  - The key anywhere but Railway (not Vercel, not the repo, not `.env`).
  - A combo created for a ticket the owner never tapped (no bulk creation:
    Kalshi caps new combo markets at 5,000 per user per 7 days, and creating
    them unasked is noise on Kalshi's side).
  - Any change to a commitment, a ticket's legs, prices or scores (§2).

## 3. Approaches (decided)

| | How | Trade-off |
|---|---|---|
| A. Leg checklist | Per-leg event links, built from stored tickers | No key, always works; not one tap |
| B. Look up an existing combo | Page through Kalshi's public list of combos for one with the same legs | No key; the list can't be searched by legs, so a full scan per tap, and it usually misses |
| C. Find-or-create via the API | `POST /multivariate_event_collections/{collection}` with the legs returns the existing combo or creates it | One tap for every ticket; needs a `write::trade` key |

**Picked (owner, 2026-12-03): C + A.** C already returns an existing combo
when one exists, so B adds a slow scan in front of the same answer. B is built
only if the owner later withdraws the key.

## 4. Constraints

- **CLAUDE.md §1 exception (owner, 2026-12-03).** Kalshi has no combos-only
  permission: combo creation needs `write::trade`, the same scope as orders
  (docs.kalshi.com, API Keys, scope table). The owner approved one key, scope
  **`write::trade` only** (no `read`, no `write`, no `write::transfer`),
  Ed25519, used for combo creation and never for an order. §1 is amended in the
  same PR with that sentence and the safeguards in §6.
- **The reserve.** The create call's answer and the collection list are open,
  reserve-dated markets. This is live operational use of the owner's own
  tickets, like the board, not research: nothing is analysed or stored beyond
  the combo's tickers and the call record. Recorded as the owner's reading in
  the PR (flag if the owner disagrees).
- **Link form.** Combo pages are `https://kalshi.com/markets/<series>/<slug>/<event ticker>`,
  lower-case, the same shape as Game Day's event link (`slate.ts` `kalshiUrl`).
  Seen on indexed combo pages, e.g.
  `/markets/kxmvesportsmultigameextended/mve-sport-mutli-game/kxmvesportsmultigameextended-s2025ff28ee26947`.
  Game Day's links use the series as the slug and open the right market
  (owner, Nov 5), so the slug is taken to be ignored. **Unverified for combos
  until the owner's first tap.**
- Shell, migrations, tests: as CLAUDE.md (§5 paste-by-hand migration with a
  rolled-back self-test; `tests/` and `tests_live/` gates; no SQL outside
  `core/ledger.py`).

## 5. The design

### 5.1 Flow (C)

1. The owner taps **Open on Kalshi** on a ticket. The web inserts one
   `kalshi_combo_links` row (`queued`) for that commitment through RLS; its
   trigger queues ONE `job_queue` `kalshi_combo_link` job (the `combo_requests`
   / `payout_requests` pattern, db/076 and db/094).
2. The worker job reads the ticket's legs: each leg's `market_ticker`,
   `event_ticker`, `series_ticker` (from `parlay_leg_display`) and side (the
   commitment's leg direction).
3. It picks the collection: `GET /multivariate_event_collections` (public, no
   key; cached per Chicago day in process memory) lists each collection's
   eligible events and leg limits. The collection is the one that accepts every
   leg's event; none, or a leg count over its limit, settles `refused` with that
   reason.
4. It calls `POST /multivariate_event_collections/{collection}` with
   `selected_markets` [{market_ticker, event_ticker, side}] through the signer
   (§6). Kalshi answers with the combo's `market_ticker` and `event_ticker`.
   Kalshi's named refusals (`conflicting_leg_outcomes`, `duplicated_legs`,
   `invalid_market_combination`, 429) settle `refused` with the code; anything
   else `failed` and the job raises (job_health sees it).
5. It settles the row `answered` with the collection, the combo's event and
   market tickers and the built URL, in one transaction with the call record.
6. The page polls the row (as the combo sheet does) and, once answered, opens
   the URL in a new tab. A refused or failed row shows its reason beside the
   checklist.

**Caching.** At most one answered row per commitment: a second tap on an
answered ticket opens the stored URL without a job. A refused or failed row
may be retried by a new tap (a new row), at most 20 requests in any 10
minutes per owner (db/077's limit).

**Timing.** A ticket whose first leg has started still gets the button; Kalshi
decides (a closed leg comes back as a refusal, shown as given).

### 5.2 Leg checklist (A)

Under every ticket's legs: side (YES/NO), the leg's label as the page already
shows it, and a link to the leg's Kalshi event page,
`kalshiUrl(series_ticker, event_ticker)`. Built in the web from
`parlay_leg_display`; no worker, no key. Shown whether or not C works.

### 5.3 Data (db/104, the next free number)

> **As built (2026-12-03):** `kalshi_signed_calls` is written and committed
> *before* the request is signed (method and path only), not with the settle:
> a call the record could not hold is never sent. The HTTP status, Kalshi's
> error code and the combo tickers live on the `kalshi_combo_links` row. The
> worker reads the legs from the commitment's payload, not
> `parlay_leg_display`. The web reads `kalshi_combo_links` and
> `parlay_placements` directly; `parlay_day` and `parlay_ticket` are unchanged.

- `kalshi_combo_links` (owner app table): `commitment_id` (a real or test
  parlay commitment), `status` queued | answered | refused | failed, `reason`,
  `collection_ticker`, `combo_event_ticker`, `combo_market_ticker`, `url`,
  `is_test` (from the commitment's agent), timestamps. Insert forced to a fresh
  `queued` row; the worker settles it once (the db/076 guard shape); one
  answered row per commitment by partial unique index; never deleted.
- `kalshi_signed_calls` (append-only, TRUNCATE-guarded): every signed request
  the worker makes: time, method, path, the link row, HTTP status, Kalshi's
  error code, the combo tickers returned. Written in the same transaction as
  the settle. **A signed call not in this table did not come from this system.**
- Readers: `parlay_day` / `parlay_ticket` gain each ticket's latest link status
  and URL, or the web reads `kalshi_combo_links` directly (builder's call,
  timed per §5's rule if a shared reader changes).

### 5.4 "I placed this on Kalshi" (owner, 2026-12-03)

The owner marks a ticket as placed for real on Kalshi, optionally with what
Kalshi's confirmation shows: **stake** and **payout if it hits** (the total
back, stake included). It feeds profit and loss tracking later (Chat 9).

- Details sheet: "I placed this on Kalshi" opens two optional boxes (Stake $,
  Payout if it hits $) and a Save. Once placed, the checklist and the Kalshi
  link button fold away and the sheet shows "Placed on Kalshi · $stake to pay
  $payout" with "Not placed" to undo. The Parlays page card shows a "Placed"
  tag.
- `parlay_placements` (db/104, append-only, TRUNCATE-guarded): commitment
  (a parlay ticket only), `placed` (true; false = an undo), `stake`
  numeric(10,2) and `payout` numeric(12,2), both optional, stake 0.01–10,000,
  payout > stake when both, both NULL on an undo; **`mode` 'live'** (real
  money; never blended with paper, CLAUDE.md §1); `after_start` set by the
  database (now() at or past the ticket's first kickoff), so a mark made after
  a leg started stays apart in any later P&L; `is_test` from the agent;
  `created_at` by the database. The latest row per ticket counts. Never
  edited, never deleted.
- Read by the web directly for the day's ticket ids (no shared reader
  changes).
- Not a selection (§10.2: those refuse after the close) and not a fill: no
  contract count, no Kalshi order id. Chat 9 builds on it.

## 6. Keeping the key to combo creation

Kalshi cannot enforce it, so these layers do:

1. **Scope.** `write::trade` only: it cannot read the balance, positions or
   history, and cannot transfer.
2. **One signer, one path.** `venues/kalshi/combo_signer.py` is the only file
   that reads `KALSHI_COMBO_KEY_ID` / `KALSHI_COMBO_PRIVATE_KEY` and the only
   one that signs. It exposes one function, `create_combo(collection, legs)`.
   Internally it builds the path itself and refuses, before signing, any
   method other than POST or any path not matching
   `^/trade-api/v2/multivariate_event_collections/[A-Z0-9_-]+$`. No generic
   request function is exported.
3. **Tests that fail the build** (`tests/`):
   - the key variables are read in no other file (a repo scan, the
     `check:secret-key` idea);
   - no Python or TypeScript file names `/portfolio`, `/orders` or
     `/communications` (RFQ) as a Kalshi path;
   - the signer refuses every other method and path, and signs nothing for
     them;
   - the signature matches Kalshi's documented Ed25519 scheme on a fixed
     vector (no network);
   - `client.py` stays unauthenticated (it imports no signer).
4. **Where the key lives.** Railway variables only, pasted by the owner after
   the merge. Never Vercel, never the repo, never the root `.env`; it is never
   printed or logged (the signer logs the key id's last 4 characters at most).
   Missing key: the button reports "Kalshi key not set" and the checklist
   remains; the worker never refuses to boot over it.
5. **The record.** `kalshi_signed_calls` (§5.3).
6. **The off switch.** The owner deletes the key on kalshi.com; every call
   then answers 401, rows settle `failed` "key revoked or invalid", and the
   checklist remains.
7. **§1 amended** in the same PR (§4).

## 7. Owner steps

1. Create the key on kalshi.com → Profile → API Keys: tick **Trade
   (`write::trade`) only**, Ed25519; keep the private key file private, outside
   the repo. (Done or pending: the owner's.)
2. Paste db/104 after review.
3. After the merge: paste the key id and private key into Railway as
   `KALSHI_COMBO_KEY_ID` and `KALSHI_COMBO_PRIVATE_KEY`, then delete the file.
4. First tap on a real ticket: confirm the page opens the right combo with a
   buy option (this verifies the link form).

## 8. Left to the builder

- Whether the private key is stored as PEM or base64 in Railway (one
  variable, never split).
- The collection-matching details (fields in the collection list).
- Reading the link status through `parlay_day` or a separate read.
- Button placement and copy within the existing Parlays card and Details sheet.
- Whether a cross-sport Lotto ticket fits one collection; if none accepts it,
  it settles `refused` and the checklist is the path.

## Calls made in this document (not the owner's words)

- One answered link per ticket, cached; retries only after refused/failed.
- db/077's 20-in-10-minutes limit reused.
- The button shown even after a leg starts; Kalshi decides.
- The reserve reading in §4.
- The table names, the job name and the variable names.

**Bet $X to win $Y tickets (owner, Dec 4; db/106):** the §2 non-goal is lifted for payout-builder tickets, link only (no placed mark: a payout answer is pruned after 7 days and is never a commitment). A `kalshi_combo_links` row points at exactly one of `commitment_id` or (`payout_request_id`, `payout_ticket` 0-2). For a payout ticket the guard copies the legs from `payout_answers` into the row's own `legs` (the client names the ticket, never its legs; each leg's event is the answer's `e`, written by `consensus/payout.py` from Dec 4, else the board's), with no foreign key, so the 7-day prune leaves the link and its record intact. The signer, its one request, the signed-call record and the 20-in-10-minutes limit are unchanged. On the sheet each ticket has "Open on Kalshi": the one-tap combo when the ticket has 2+ legs and fits one, and the leg checklist always (a single bet shows only its market's page).

**As built, Dec 3 (link 151):** the stored `url` (`/markets/<series>/<series>/<event>`, the only form db/104's CHECK allows) opens ONE leg. The button opens the Kalshi app's own combo share form instead (from a link the owner shared from the app): `https://kalshi.com/markets/<series>/<series>/<COMBO EVENT>?marketTicker=<COMBO MARKET>`, built by the web from `combo_event_ticker` and `combo_market_ticker` (`comboKalshiUrl`; the series stands in for the app's game slug). Tapped on the owner's phone it opened all 4 legs in the Kalshi app; on the website it lands on the combo builder with all 4 in the slip. `https://kalshi.com/combos?marketTicker=…` works on the website but opens the app's Combos tab empty. The stored column is unchanged (no migration).

