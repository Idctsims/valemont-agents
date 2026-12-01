# Fit Lab Phase 6.1: the vision service, the size profile and the inbox

**Status: BUILT on `chat6-fitlab`, 2026-11-30 (owner's go, §0.19 of the
plan); not merged.** The owner's steps remain: paste db/096, create
`SUPABASE_INBOX_KEY`, build the Shortcuts. Then the live gate and the phone
checks follow. H4 is skipped and detection uses Sonnet (owner, Nov 30). The
bucket and its policy were made in the dashboard (owner, Nov 30).

**What was built, and how it was checked (2026-11-30):**

- **db/096**
  - On a scratch PG 17 holding production's public schema (dumped as
    `valemont_readonly`), with Supabase roles, `auth` and `storage`
    stubbed, and the bucket and its policy as made in the dashboard:
    - it passes as one transaction;
    - it passes again on a re-paste;
    - **24 file mutations and 4 environment cases are each red**, and a
      control (another bucket's policy) stays green;
    - 35 INSERT tuples checked mechanically, 0 mismatches.
  - One mutation stayed green on the first run: the rate limit removed
    from `inbox_receive` (a `NULL <> 'rate'` comparison). The self-test now
    uses `IS DISTINCT FROM` throughout.
- **Worker**
  - `core/vision.py`, the shared service: scene_items and slip, Sonnet, one
    retry, then it raises.
  - `fitlab/slots.py` (§0.14a), `fitlab/sizes.py` (the H7 twin),
    `fitlab/detect_job.py`, and `vision_detect` on the queue.
  - `scripts/vision_try.py` for the slip check.
  - `tests/` **1,758 OK** (25 new, `tests/test_fitlab.py`). The system-jobs
    count is now 47.
  - `tests_live/test_fitlab_sql.py`: **7/7 on the scratch copy**. Not yet
    run on production: db/096 is unpasted.
- **Web**
  - `/api/inbox`.
  - `check:secret-key`, now one key per route.
  - `/settings/inbox`, `/lookbook/profile`, `/lookbook/inspo` and
    `/lookbook/inspo/[id]`.
  - Nav: under Settings; the Lookbook pillar stays unbuilt (Q3).
  - CSP `img-src` gains the Supabase origin.
  - `public/shortcut/capture.js` and `docs/fitlab_shortcut.md`.
  - Checks:
    - tsc clean;
    - `pnpm lint` clean, 0 warnings;
    - `pnpm test:unit` 336 passed (12 new: the size twin, the inbox's
      refusals, the profile, and the capture script in Chromium on
      synthetic SKIMS, DXL and RL pages);
    - a local production build;
    - the logged-out smoke spec, 33 passed (`/api/inbox` 401, not
      login-redirected).
- **db/096 applied 2026-12-01 01:13:21 UTC** (the second paste; the first
  refused cleanly because the storage policy was not yet saved).
  - Verified via db_inspect; recorded in CLAUDE.md on main.
  - `tests_live.test_fitlab_sql` on production: **7/7**.
  - The metered gate (main merged in, `ecabe81`): **576 tests, 4 failures,
    0 errors, 0 skipped; ~3.78 MB; 1,727 s.**
  - All 4 failures are the quarantine guard's whole-table count racing the
    production parlay agents (the flake open PR #160 fixes): none is a Fit
    Lab test, and the 4 by name pass 4/4.
- **Not run (pending):**
  - the owner specs `e2e/fitlab-inbox.spec.ts` and
    `e2e/screens-fitlab-61.spec.ts` (they need `SUPABASE_INBOX_KEY`);
  - a real Claude call;
  - the Shortcuts on the iPhone.
Written 2026-11-30 on branch `chat6-fitlab`. The parent plan is
`docs/fitlab_plan.md`: its §0 holds the owner's binding answers, and its §6
is the phase list this expands. The build waits for Chat 6's slot in the
sequence (8 → 9 → 10–12 → 6 → 13) unless the owner moves it.

---

## 1. What 6.1 delivers, and what it does not

**In:**
1. **The shared vision service** (Chat 6 item 1). An image goes in and
   structured JSON comes out, with a confidence on each field. It has two
   schemas: `scene_items` (every item of any kind, with a box) and `slip`
   (a test bet slip, to prove the service is shared).
2. **The size profile.** It is versioned, filled in by the owner in the
   app, and never inferred.
3. **The inbox.** The "Send to Valemont" iOS Shortcut and `/api/inbox`,
   with a hashed, revocable token and the dedicated `SUPABASE_INBOX_KEY`
   (§0.10).
   - An image sent to the inbox is detected by the vision service.
   - A link or a Safari page capture is stored and waits for 6.2's
     ingest, shown as "waiting for Fit Lab ingest", never dropped.
4. **The H4 comparison.** Sonnet against Haiku on the owner's 10 test
   screenshots. The owner picks the tier from the report.

**Out (later phases):** pieces and the Rack (6.2), the table board and Fits
(6.3), the finder and SerpApi (6.4), the designer and Style DNA (6.5),
Pinterest, discovery and Watch (6.6), closet photos (after the rest, §0.5).

---

## 2. Questions for the owner (ANSWERED 2026-11-30)

- **Q1 (the frame):**
  - **Height: required.**
  - **Build note, preferred trouser break, sleeve preference: optional.**
  - **No weight field.**
- **Q2: the worker**, with 1-hour signed URLs, as recommended.
- **Q3: yes.** The Lookbook stays off the nav until 6.2.
- **Q4/Q5:** `C:\Users\12563\Pictures\fitlab\refs`, `\tests` and `\slip`
  were created 2026-11-30 and are empty. The H4 run waits for `\tests`;
  the slip check waits for `\slip`.

The questions as asked:

- **Q1. The frame, for condition 14b.** The proportion-and-length critique
  needs the frame, not only garment sizes. Proposed new size-profile
  fields:
  - **height**: required for the critique;
  - **weight or a build note**: optional, your call;
  - **inseam worn**: the break you like (no break, slight, full);
  - **sleeve preference**.

  Which of these do you want? The system never infers any of them.
- **Q2. Where the vision service runs (D2).** Recommended: **on the
  worker**, as a `job_queue` job (`vision_detect`), with retries and
  `job_health` like every other job.
  - The image never passes through Postgres.
  - The inbox route stores it in the private bucket and puts a **signed
    URL valid for 1 hour** in the job.
  - The worker hands that URL to Claude as an image URL, so the worker
    never downloads the bytes, and Railway needs no new key.
  - Cost of this choice: a job still failing after the URL expires
    fails, with the reason "re-send the image".
  - The alternative is to run detection in the web route after it
    answers. That holds the Vercel function open for 5–10 s, with no
    retry or `job_health`.
- **Q3. Lookbook in the nav.** Recommended: it stays `built: false` (out of
  the dock, More and rail) until 6.2 gives it a Rack. In 6.1 its pages are
  reached from Settings: Size profile at `/lookbook/profile`, the Shortcut
  token at `/settings/inbox`, Inspo results at `/lookbook/inspo/<id>`.
- **Q4. A test slip.** Any sportsbook or Kalshi slip screenshot, for the
  `slip` schema's done-when. Put it in `C:\Users\12563\Pictures\fitlab\slip\`.
- **Q5. Your images.** `C:\Users\12563\Pictures\fitlab\refs` and `\tests`
  did not exist on 2026-11-30. The H4 run waits for the 10 test
  screenshots; the refs wait for 6.5.

---

## 3. The build, in order

### Step 0. The owner creates the `fitlab` bucket in the dashboard (before db/096)

Why the dashboard (checked 2026-11-30):
- `supabase_storage_admin` owns `storage.buckets` and `storage.objects`.
- Our `postgres` role is neither a superuser nor a member of that role.
- `CREATE POLICY` needs the table's owner, so a migration cannot add the
  read policy.
- CLAUDE.md §5 keeps migrations in `public` anyway.

**Walkthrough** (Supabase dashboard, the Valemont project; the separate
account, never through an MCP):
1. **Storage** in the left sidebar, then **New bucket**.
2. **Name:** `fitlab` (lowercase, exactly).
3. **Public bucket: OFF.** It must stay private: every read goes through a
   signed URL.
4. **Restrict file upload size: ON, 5 MB** (the route's cap; resized
   screenshots are well under 1 MB).
5. **Allowed MIME types:** `image/jpeg, image/webp, image/png`.
6. **Create bucket.**
7. Open **Storage → Policies** (or the bucket's **Policies** tab). Under
   `fitlab`, choose **New policy**, then **For full customization**.
8. **Policy name:** `fitlab owner read`.
9. **Allowed operation:** SELECT only (leave INSERT, UPDATE and DELETE
   unticked).
10. **Target roles:** `authenticated`.
11. **Policy definition (USING):**
    `bucket_id = 'fitlab' and public.is_owner()`
    (checked 2026-11-30: `authenticated` may execute `public.is_owner()`,
    `anon` may not; the same function guards every app table.)
12. **Review**, then **Save policy**.
13. Add **no other policy** on `fitlab`. Uploads come only from
    `/api/inbox` with `SUPABASE_INBOX_KEY` (a secret key bypasses RLS);
    the owner's session only reads, to make signed URLs.
14. Tell me "bucket done". db/096 then asserts it (below).

### Step 1. Migration `db/096_fitlab_inbox_vision.sql`

**`db/096` is reserved on main for this phase** (`0b4d9a2`, 2026-11-30;
CLAUDE.md "Next new file" now reads `db/097`). Before writing the file, read
CLAUDE.md again to confirm the reservation still stands.

**db/096 does not create the bucket or any storage policy.** Its first
statement is a DO block that, run as `postgres` (which has USAGE on
`storage` and SELECT on `storage.buckets`), refuses the whole paste unless:
- `storage.buckets` has a row with `id = 'fitlab'` and `public = false`;
- `pg_policies` has `fitlab owner read` on `storage.objects`, a SELECT
  policy for `authenticated`, and no other `fitlab` policy for INSERT,
  UPDATE or DELETE.

It only reads `storage`; it never writes there. A `tests_live` test repeats
the same check over `DATABASE_URL`. `valemont_readonly` has no USAGE on
`storage`, so db_inspect cannot see the bucket. That is not changed.

The usual rules apply:
- the rolled-back self-test DO block;
- a scratch PG 17 run with mutations, each of which must turn it red;
- INSERT tuples checked mechanically;
- every TRUNCATE assertion names every referencing table;
- no `CASE` inside an `IF` unless it is parenthesized;
- in a self-test, never read back in the same statement as a function
  that writes.

| Object | Kind | Notes |
|---|---|---|
| `size_profiles` | **append-only**, TRUNCATE-guarded | `version` unique, `profile` jsonb (validated by CHECK on the required keys: tops letter + tall flag, chest, waist, inseam, rise, shoe size + width, hat, per-category fit, per-brand overrides, **height (required, Q1)**; optional `build_note`, `trouser_break` (none / slight / full), `sleeve_pref`; **no weight field**), `is_test`, `created_at`. Owner INSERT and SELECT by RLS; no UPDATE or DELETE |
| `inbox_tokens` | app table | `token_sha256` unique, `label`, `created_at`, `revoked_at` (set once, by trigger), `last_used_at`, `is_test`. Owner SELECT, INSERT, UPDATE of `revoked_at` only. The route reads it with the inbox key |
| `inbox_items` | **append-only** | `token_id`, `kind` (image / url / page), `url`, `page` jsonb (≤ 256 KB, CHECK), `storage_path`, `received_at`, `is_test`. Status lives in a separate append-only `inbox_item_events` (queued, detected, waiting_ingest, failed + reason), so the item row never changes |
| `extractions` | **append-only** | `inbox_item_id` or an upload, `storage_path`, `width`, `height`, `schema` (scene_items / slip), `model`, `ai_usage_id`, `result` jsonb, `is_test` |
| `extraction_items` | **append-only** | `extraction_id`, `idx`, `kind`, `category`, `slot` (when apparel: one of the six, §0.14a), `attributes` jsonb, `brand_guess`, per-field `confidence`, `box` (0–1000 ints, CHECK) |
| `extraction_box_edits` | **append-only** | `item_id`, `box`. The newest edit wins; the detection is never changed |
| Storage bucket `fitlab` | private | **Made in the dashboard (Step 0), not here.** db/096 only asserts it exists, is private, and has exactly the owner SELECT policy |
| `add_test_inbox_token`, `add_test_size_profile` | test helpers | e2e marker, test rows only (db/027 pattern) |
| `ctx_fitlab()` | provider (not a brief section) | the current size profile and the last 5 extractions' item counts: small, for Wags |

RLS is on for every table: anon nothing, `valemont_readonly` SELECT. None
of these is a money table, so none carries `mode`.

### Step 2. The vision service (worker)

- **`workers/core/vision.py`** goes through `core/ai.complete()`, which
  already takes arbitrary message blocks. An image is an `image` block
  with a URL source. No change to `core/ai.py`.
  - `analyze(image_url, schema, *, width, height)` returns a validated
    result.
  - The schemas are dataclasses with JSON Schema generated for the
    structured output.
  - An invalid answer is retried once, then fails loudly.
  - Boxes come back in the pixels of the image Claude saw, which is
    already resized to a long edge of 1568 at upload (the coordinates
    guide). They are converted to 0–1000 and clamped.
- **The job `vision_detect`** (`job_queue`): it writes `extractions`, then
  `extraction_items` and an `inbox_item_events` row, in one transaction
  through `core/ledger.py`.
- **Model:** the default is Sonnet until the H4 report; then the owner's
  pick. Calls are non-critical, so the budget guard downgrades them at
  80%.
- **Slot mapping (§0.14a):** apparel categories map to the six slots in
  one table (`vision/slots.py`, tested). An unmappable apparel item gets
  `accessories` and a flag, never NULL.

### Step 3. `/api/inbox` and the Shortcut

- **The route** (Node runtime):
  1. Check the `Authorization: Bearer` token: sha256 the presented value,
     look it up with `SUPABASE_INBOX_KEY`, reject if `revoked_at` is set.
     Every refusal is 401 with no detail.
  2. Rate limit: 20 per 10 minutes per token, counted in `inbox_items`.
  3. Body ≤ 5 MB. `kind` image is multipart JPEG; url or page is JSON.
  4. An image goes to `fitlab/inbox/<uuid>.jpg` in Storage. Then write
     the item row and a `job_queue` row with the signed URL (Q2).
  5. Answer 202 `{id}` within about a second.
  - `check:secret-key` becomes a route-to-key map:
    `SUPABASE_SECRET_KEY` → `/api/watchdog` only, `SUPABASE_INBOX_KEY` →
    `/api/inbox` only. Either key read anywhere else fails lint.
- **`/settings/inbox`** (the owner's session): Create a token shows it
  once, with a copy button and the Shortcut walkthrough. Revoke takes one
  tap. Last used is shown.
- **The Shortcut:**
  - Built by hand from `docs/fitlab_shortcut.md` (step-by-step, with
    screenshots). Shortcuts cannot be generated as a signed file from the
    repo.
  - The page-capture JavaScript is a committed file
    (`apps/web/public/shortcut/capture.js`, plain text to paste), with a
    unit test against saved SKIMS, DXL and RL pages.
  - It accepts Safari pages, URLs and images, and resizes an image to a
    1568 px long edge, as JPEG, before sending.
  - The token is pasted into the Shortcut's Text action once.

### Step 4. The size profile page (`/lookbook/profile`)

- One form, mobile-first, with 44 px targets, sectioned as tops, bottoms,
  shoes, hat, frame (Q1) and per-brand overrides.
- Saving writes a new version. Earlier versions are listed read-only, with
  dates.
- Server actions return `ActionResult`; refusals use `Refusal`.
- **The size normalizer** (H7) lands here, as a TS module plus its Python
  twin, with the H7 table as their shared test fixture
  (`docs/size_normalize_cases.json`). A drift test keeps the two in sync.
  It must also read the schema.org `SizeSpecification` object that DXL
  uses.

### Step 5. Inspo results, minimum (`/lookbook/inspo/<id>`)

- The image (signed URL), boxes and chips from `extraction_items`, the
  attributes and confidence per item, and nudging a box (writes
  `extraction_box_edits`).
- No search lanes: those are 6.4.
- Built from the Extractor mockup on `/design/fitlab`, with the test
  data replaced by real rows.
- CSP: `img-src` gains the Supabase origin.

### Step 6. The H4 comparison

- `scripts/vision_eval.py` reads `C:\Users\12563\Pictures\fitlab\tests`,
  resizes each image locally and runs both models through `complete()`
  (logged to `ai_usage`, purpose `vision_eval`).
- It writes `docs/fitlab_h4.md` with: items per image, attributes, box
  crops as coordinates, $ and latency.
- **No image or crop is committed.**
- The owner marks the wanted items and the box usefulness in the doc. The
  recall is computed from those marks, and the owner picks the tier.
- Estimated cost: under $0.20.

---

## 4. Tests and the gate

- **`tests/`**, stubbed with no network:
  - vision result validation (valid, invalid then retry, invalid twice
    refuses);
  - box conversion and clamping;
  - slot mapping, including that it is never NULL;
  - the size-normalizer fixture (the H7 table, plus `SizeSpecification`);
  - the `vision_detect` job writing through the stub ledger;
  - the signed-URL-expired path failing with its reason.
- **`tests_live/`**, run on production as `_test`, filtered by own ids:
  - db/096: RLS, grants (anon nothing; readonly SELECT; authenticated
    exactly as the table above);
  - append-only and TRUNCATE guards; `revoked_at` set once;
  - the `inbox_items` page cap;
  - the bucket's policies;
  - the self-test helpers.
  - Then the full metered `tests_live -v` as the merge gate.
- **Web:**
  - `pnpm test:unit`: the token hash, the route's refusals (bad token,
    revoked, over the rate, over the size), the capture JS on the saved
    pages, the normalizer twin.
  - `pnpm lint`, including the new `check:secret-key` map. tsc.
  - e2e logged out: `/api/inbox` 401 without a token.
  - Owner specs: `fitlab-inbox.spec.ts` (a test token posts an image and
    a URL; the image is detected; revoke then refuse) and
    `screens-fitlab-61.spec.ts` (profile and inspo, phone and desktop,
    both themes).

## 5. Accounts and keys introduced in 6.1 (with a walkthrough at the step)

0. **The `fitlab` bucket and its read policy**, created by the owner in
   the Supabase dashboard (§3 Step 0), before db/096 is pasted.
1. **`SUPABASE_INBOX_KEY`**: a new secret key created in the Supabase
   dashboard (API keys → New secret key, named `vercel-inbox`). It is set
   on Vercel Production and Preview as Sensitive, and in
   `apps/web/.env.local`. Never on Railway, never printed.
2. **The iOS Shortcut**, on the owner's iPhone, with "Allow Running
   Scripts" enabled once (Shortcuts settings, Advanced).
3. **Nothing on Railway** under Q2's signed-URL design. No SerpApi yet
   (6.4).

## 6. Cost of 6.1

| Item | Estimate |
|---|---|
| Detection, at the placeholder 30 screenshots a month | ~$0.36 on Sonnet / ~$0.02 on Haiku |
| H4 comparison, once | < $0.20 |
| Storage | ~250 KB a screenshot, ~7.5 MB a month |
| Database | the tables above, well under 1 MB a month at this volume |
| Worker RAM | no new library and no image handling on the worker (Q2), so the baseline is expected unchanged; measured after deploy |

## 7. Done when (the owner ticks)

- [ ] The `fitlab` bucket was created in the dashboard (private, 5 MB,
      images only, the one owner SELECT policy), and db/096's assertion
      passed
- [ ] db/096 applied and verified (log row, RLS, grants, bodies), recorded
      in CLAUDE.md the same session; the reservation line becomes the
      applied record
- [ ] Size profile: filled in, saved, edited again; the first version is
      still listed, read-only
- [ ] The Shortcut is installed; a screenshot shared from Photos appears
      at `/lookbook/inspo/<id>` with its items boxed, within a minute
- [ ] A product page shared from Safari makes an inbox row with the
      captured page, marked "waiting for Fit Lab ingest"
- [ ] A revoked token is refused (401), seen on the phone
- [ ] The same vision service tags an outfit screenshot and reads the test
      slip (Chat 6 item 1)
- [ ] Every apparel item carries one of the six slots (§0.14a)
- [ ] The H4 report is in `docs/fitlab_h4.md`, and the owner picked the
      tier
- [ ] Every Claude call is in `ai_usage`; the month's projection is inside
      budget
- [ ] `tests/`, full metered `tests_live -v` (0 unnamed skips), unit,
      lint, tsc green; the screenshot gate (phone and desktop, both
      themes) approved
- [ ] Worker RSS at rest read after the deploy, against the ~140–150 MB
      baseline

## 8. Risks specific to 6.1

| Risk | Mitigation |
|---|---|
| A signed URL expires before the job runs | 1 h validity against a 10 s poller; on expiry the job fails with "re-send" (tested), never silently |
| Claude refuses or can't fetch the URL | The failure is recorded on `inbox_item_events` and the job's retry policy applies; after 5 attempts it is failed and visible on `/settings/health` |
| A leaked Shortcut token | Hashed at rest; revoke in one tap; rate-limited; it only writes inbox rows (nothing readable through it) |
| The Shortcut JS breaks on a site | It sends the URL anyway (kind url), so 6.2's ladder still has a path; the capture JS is unit-tested on saved pages |
| Boxes misplaced | Nudge edits are append-only; H4 measures box usefulness before the owner relies on it |


---

## 9. Phase 6.1b: uploading screenshots in the app (owner, 2026-12-01)

**Why:** the owner adds screenshots (§0.21 of the plan), so this is the main
way in. The Shortcut stays optional.

**Status: BUILT on `fitlab-app-upload`, not merged.** db/097 is written and
not pasted.

### 9.1 What it does

- An **Add screenshots** box at the top of Lookbook → Inspo:
  - pick up to 20 from the camera roll (several at once);
  - on a computer, paste or drop them.
- **In the browser**, each image is:
  - resized to a 1568 px long edge as JPEG (0.85);
  - uploaded straight to the private `fitlab` bucket under `uploads/`, with
    the owner's own session. No secret key is involved, and Vercel's 4.5 MB
    request limit doesn't apply.
- **Then a server action:**
  - signs each file for 1 hour (signing fails for a file that isn't there);
  - records it with `inbox_upload()`, which queues ONE `vision_detect` job,
    exactly as a Shortcut image does.
- The Inspo list shows it as "Finding items", then the result.

### 9.2 The owner's step before db/097: one more storage policy (dashboard)

1. Storage → Policies → **New policy** under `fitlab` → **For full
   customization**.
2. **Name:** `fitlab owner upload`
3. **Allowed operation:** **INSERT** only.
4. **Target roles:** `authenticated`
5. **WITH CHECK:** `bucket_id = 'fitlab' and public.is_owner() and name like 'uploads/%'`
6. **Review**, then **Save policy**.

Read it back after saving (via db_inspect: `pg_policies` is readable)
before db/097 is pasted.

### 9.3 db/097 (reserved on main; written; not pasted)

- **`inbox_items.source`**, `shortcut` | `app`:
  - an app upload carries no token, is an image, and lives under
    `uploads/`;
  - Shortcut images stay under `inbox/`;
  - test rows sit under `<prefix>/test/`.
- `token_id` is now nullable.
- The stamp trigger takes `is_test` from a token only when there is one.
- **`inbox_upload()`**, SECURITY DEFINER:
  - for the signed-in owner only (never anon);
  - at most 40 uploads in 10 minutes;
  - test rows only with the verified e2e marker.
- **Section 0** (read only) refuses unless the bucket is private and
  exactly two policies reference `fitlab`:
  - the owner read (SELECT);
  - the owner upload (INSERT, `uploads/` only).
  - Names are matched as prefixes.
- Existing rows: all are Shortcut test rows, kept as they are
  (`source = 'shortcut'`).

**Checked on a scratch PG 17** (production's schema at db/096, both
policies stubbed as the dashboard makes them):
- it passes as one transaction and on a re-paste;
- **21/21 cases as expected**: 14 file mutations and 6 environment cases
  red; the other-bucket control green;
- on the first run, 2 mutations stayed green. Both were weak self-test
  probes, fixed: an unknown-source probe another check caught first, and an
  unasserted is_test inheritance;
- 10 INSERT tuples checked;
- `tests_live.test_fitlab_sql` 9/9, two of them new for db/097.

### 9.4 Web, and checks

- `src/lib/fitlab/upload.ts` (the resize maths and the paths, unit-tested).
- `prepareUploads` and `registerUploads` (Inspo's actions).
- `src/components/fitlab/upload-screenshots.tsx`.
- Inspo's copy now leads with uploads.
- Settings → Shortcut inbox labels app uploads "Upload".
- tsc clean; lint clean (0 warnings); `test:unit` 338 passed (2 new).
- Owner e2e: `fitlab-inbox.spec.ts` test 4, a real JPEG through the
  camera-roll input to `detected` (~$0.013).

### 9.5 Done when (the owner ticks)

- [ ] The `fitlab owner upload` policy is saved and read back
- [ ] db/097 applied and verified; recorded in CLAUDE.md the same session
- [ ] Merged and deployed
- [ ] On the phone: add 3 screenshots from the camera roll; each shows
      "Sent: finding items", then appears in Inspo with its items boxed
- [ ] The owner e2e test 4 passes
