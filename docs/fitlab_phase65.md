# Fit Lab Phase 6.5: build from a reference, the colour check, Style DNA

**Status: BUILT on `fitlab-65` (owner-approved and "build it", 2026-12-01);
db/100 applied 18:57:04 UTC Dec 1 and verified; merged 2026-12-01, PR #170,
merge `c00673d`, 22:16:56 UTC; Railway and Vercel production `success`.** Build record: §12. Plan:
`docs/superpowers/plans/2026-12-01-fitlab-65.md`. Parent plan: `docs/fitlab_plan.md` (§0 holds the owner's binding
answers; §6 the phase list). 6.1–6.4 are live; their owner checks are
still open and come after Fit Lab is finished (owner, Dec 1).

---

## 1. Intent (owner, Dec 1)

The owner works from images of looks he likes. 6.5 turns one of those
images into a fit he can actually wear or buy, and keeps his fits' colours
working together the way a stylist would.

- **"The builder should build fits based on a ref image I upload and can
  include stuff I have in the rack in app or find stuff that matches."**
- **The critique is replaced by colour help:** "just making sure colors
  coordinate in a fit like a stylist."
- **Reference images are uploaded in the app** once 6.5 is built, not
  dropped in `Pictures\fitlab\refs` (that folder is empty and is retired).
- The owner said "your recs" to the proposals below that are marked as
  mine (Style DNA's shape, approach C, Rack first, search on tap).

### Goals
1. **Build from a reference:** upload an image, get its pieces, each
   matched to something in the Rack or offered to the finder, then open the
   result on the table.
2. **The colour check:** a stylist's verdict on any fit's colours, with
   fixes that point at the Rack first.
3. **Style DNA:** a short written summary of the owner's style that both of
   the above lean on, refreshed as he saves things.
4. **Ask Wags about this fit:** follow-up questions go to the existing Wags.

### Non-goals
- A Fit Lab chat of its own (approach B, not chosen).
- The required proportion-and-length critique (§3 below).
- IG post suggestions (BUILD_BRIEF §6 item; left out, my call).
- Searching a colour suggestion directly. The finder runs only on a
  detected item (`finder_searches.item_id` references `extraction_items`);
  widening it is its own change.
- Editing Style DNA by hand, or reacting to it. Later, if wanted.
- Anything that buys, or that changes a fit without the owner's tap.

### Anti-goals (a failure even if it works)
- **Burning SerpApi searches the owner didn't ask for.** A 5-piece look
  searched automatically costs up to 10 of the 250 free a month. Searches
  run only on a tap.
- **A colour check that rewrites the fit.** It advises; the owner swaps.
- **A Style DNA rebuild on every save,** quietly spending the AI budget.
- **Suggesting a Rack piece that isn't in the same slot,** or an archived
  one.

---

## 2. Approaches considered

| | What | Trade-off |
|---|---|---|
| A | Buttons: a Build page, a "Check colours" button, a Style DNA card | Cheap, predictable, testable; no follow-up conversation |
| B | A Fit Lab chat (the plan's original designer, a Wags thread with Fit Lab context) | Flexible; every step a paid chat turn, hard to make reliable, rebuilds Wags |
| **C** | **A, plus "Ask Wags about this fit" opening the existing Wags with the fit and Style DNA as context** | **Chosen** (my recommendation; owner: "your recs"). A covers the two things the owner described in one tap each; Wags already exists for open questions |

---

## 3. Decisions that change earlier records

1. **§0.14b is retired (owner, Dec 1).** The critique with a required
   `proportion_and_length` section is replaced by the colour check. Height
   and the frame fields stay in the size profile (6.1); nothing requires
   them in an output. `fitlab_plan.md` §0 gets a new item recording this,
   and §6's 6.5 done-when lines are replaced by §9 here.
2. **"The designer" becomes three features** (build, colour check, Style
   DNA) plus the Wags link. `fitlab_plan.md` H8 and §4's line "the
   designer's threads reuse `wags_threads`" are superseded: there is no
   Fit Lab thread type; Wags is opened with a page context.
3. **References come in through the app.** `fitlab_plan.md` §0.2's
   `\refs` folder is retired (empty, never used).
4. **The colour check reads its image from the web (owner, Dec 1: "your
   rec").** It is the one exception to §0.16 Q2 ("the vision service runs
   on the worker"): the owner waits on the answer, so it is a direct
   web-side Sonnet call (~5–10 s), and the board image is sent inline and
   never stored. Detection of uploads stays on the worker.

---

## 4. Build from a reference

### What the owner does
1. On Inspo, **Add references** (beside the existing Add screenshots). The
   upload is the existing 6.1b path (`inbox_upload()`, source `app`); the
   only difference is the item is **marked as a reference**. An existing
   Inspo item can be marked or unmarked from its page too.
2. Detection runs as it does today (the worker's `vision_detect`, async).
3. On the item's page, once detection has landed, **Build a fit from
   this**. Before then the button reads "Reading the image…" and the page
   polls (the pattern Inspo already uses for a queued item).
4. The **Build page** (`/lookbook/build/[id]`) shows, for each worn item in
   the image (kind clothing/footwear/accessory, with a slot), in slot order
   head, outer, top, bottom, shoes, accessories:
   - the item's crop from the reference, and
   - **the Rack piece chosen for it,** with one line of why ("closest
     colour: both washed black; yours is a heavier denim"), and up to 2
     runners-up to switch to; **or "Nothing in your Rack for this"**.
   - Every row has the existing **Find exact / Find similar** buttons
     (6.4's `FindIt`: one search per tap, the guard and cache as they
     are). A result's **Save to Rack** from this page carries the build
     and the row (`/lookbook/rack?add=<url>&build=<id>&item=<item id>`);
     once the piece is saved, the Rack writes a `fit_build_choices` row
     making it that row's choice and returns to the Build page. **My
     call:** the link lives in `fit_build_choices`, not in
     `pieces.extraction_item_id`, so 6.2's rule (that column only on a
     screenshot piece, never changed) stays as it is.
   - The owner can switch a row to a runner-up or untick it. **Every such
     edit is saved** as a `fit_build_choices` row (append-only, the newest
     per row wins), so leaving the page (Save to Rack does) loses nothing.
     The model's picks in `fit_builds` are never changed.
5. **Open on the table** opens a new board with the chosen pieces laid out
   (`/lookbook/fits/new?build=<id>`: the server reads the build and its
   choices, the model's pick where the owner made none, unticked rows
   left out), placed by `nextSpot()`. From there it
   is 6.3's board: arrange, save, export.

### How matching works (my calls)
- **Candidates:** Rack pieces with status `owned` or `want` (never
  `archived`), **in the same slot** as the reference item. Filtered in SQL
  before any AI call. A slot with no candidates is "nothing in your Rack"
  without asking the model.
- **The pick:** one Sonnet call per build, text only, structured output
  (zod, the `lib/fitlab/link.ts` pattern). It gets each reference item's
  category and attributes (colour, material, fit notes from detection) and
  the candidates' slot, category, title, brand and colour, plus Style DNA's
  summary. It returns, per reference item: the chosen piece id or none, up
  to 2 runners-up, and a one-line reason. A returned id that is not one of
  that item's candidates is dropped (the server validates; never trust the
  model's ids).
- **Owned before want** when the model judges two equal (stated in the
  prompt), so the build leans on what he already has.
- **Web-side**, under the owner's session, through `lib/ai/claude.ts` and
  the budget guard (`purpose: fitlab_build`, non-critical). Typical
  ~3k in, ~0.5k out: ~$0.011.
- **Stored:** each build is a row in `fit_builds` (below), so the page
  reloads without paying again. A **Rebuild** button (after Rack changes)
  writes a new row; the newest is shown.

---

## 5. The colour check

### What the owner does
- **Check colours** on the board (a fit being made or edited, saved or
  not) and on a saved fit's page.
- The answer appears in a panel under the table:
  - **A verdict:** *works*, *close* or *clashes*.
  - **Two or three sentences,** as a stylist would say it: which colour
    anchors the fit, what supports it, what fights it and why.
  - **Per piece:** its role (anchor, support, accent, neutral) and a short
    note.
  - **Fixes,** only when the verdict isn't *works*, at most 3. Each names
    the piece to swap and either **a Rack piece in the same slot** that
    fixes it (tap to swap it on the board: the owner's tap, never
    automatic) or, when the Rack has none, **the colour and kind to look
    for** (text only; see Non-goals).
- On a saved fit's page, the latest check for that version is shown, with
  its time. A check on an older version stays with that version.

### How it works (my calls)
- **Inputs:** the board drawn to an image in the browser (6.3's
  `exportFit()`, downscaled to ~800 px wide JPEG, sent inline, **not
  stored**), each piece's slot, category, title and colour, Style DNA's
  summary and palette, and the Rack's same-slot candidates for each piece
  (as in §4, owned and want only). The image matters: a stylist reads
  shades, and recorded colours are words like "navy".
- **One Sonnet vision call,** structured output, web-side, `purpose:
  fitlab_colour`, non-critical. ~2.5k in (image ~1.2k), ~0.5k out:
  ~$0.010.
- **Validated:** a fix's Rack piece must be one of the candidates sent for
  that slot; a fix naming a piece not on the fit is dropped. If the
  structured output fails validation, retry once, then show "Couldn't
  check the colours this time" (nothing stored).
- **Stored:** `colour_checks` (below). **My call on reuse:** a check on a
  saved version is reused at no cost when that version already has one
  (a version never changes, layout included); **Check again** forces a new
  one. A check on an unsaved board is never reused: the picture changes
  when a piece moves, so every tap is a new call (~$0.01).

### The stylist's rules (in the prompt; my draft, the owner can edit)
- One anchor colour; everything else supports or contrasts it on purpose.
- At most one loud accent.
- Neutrals (black, white, grey, navy, cream, tan, olive, brown) carry the
  fit; temperature (warm vs cool) should agree across the neutrals.
- Tonal fits (shades of one colour) are a valid choice, not a clash.
- Shoes and accessories either echo a colour above them or stay neutral.
- Lean toward the palette in Style DNA when suggesting a fix.
- The owner's five principles (§0.11) stay in the prompt as background;
  only colour is judged.

---

## 6. Style DNA

### What the owner sees
A card at the top of the Lookbook's Rack page (and its own small page,
`/lookbook/style`), written in the second person:
- **Summary:** 3–5 sentences on the style.
- **Palette:** up to 8 named colours with a swatch (hex from the model,
  shown as a swatch only; the name is the data).
- **Silhouettes and staples:** short lists ("relaxed straight-leg
  trousers", "boxy heavyweight tees").
- **Built from:** how many references, Rack pieces, fits and Inspo items it
  read, and when.
- Before there is enough to read (fewer than 3 references and 3 Rack
  pieces), the card says so and what to add.

### How it is built (my calls)
- **Inputs, text only:** the detection results of every image marked as a
  reference (categories, slots, colours, materials), the Rack (owned and
  want: slot, category, title, brand, colour), saved fits (their pieces'
  slots and colours), and the last 30 days of Inspo detections. Text, not
  images: the reference images were already read by detection, and
  re-sending 20 images on every rebuild would cost ~$0.06 a time.
- **A worker job** `style_dna` (Sonnet, through `core/ai.py`,
  non-critical), queued through `job_queue`:
  - **queued** when a reference is marked or unmarked, a piece is saved or
    changes status, or a fit is saved;
  - **debounced:** it runs 20 minutes after the last change, and **at most
    4 rebuilds a Chicago day** (the screening rerank pattern);
  - **my call on the cap:** a change after the 4th rebuild is never
    dropped. One job stays pending and runs at the next Chicago day's first
    slot (00:20), reading everything up to then; the card says "Updates
    tomorrow: 4 rebuilds today";
  - ~4k in, ~0.6k out: ~$0.014 a rebuild.
- **Stored:** `style_dna` (append-only versions). The newest is current;
  every build and colour check records the version it read.
- **Read by:** the builder, the colour check, Wags (through `ctx_fitlab`).

---

## 7. Ask Wags about this fit

- A button on a saved fit's page and on the Build page.
- Opens the existing Wags sheet with a page context: Fit Lab becomes a
  Wags pillar (`lib/wags/page-context.ts` `PILLARS`, `/lookbook*` in
  `PILLAR_OF`), and the slug is the fit (or build) id. `pageSlice` adds that
  fit's pieces (slot, title, colour) and its latest colour check.
- `ctx_fitlab()` gains `style_dna` (the current summary and palette), Rack
  counts by slot and status, and the 5 latest fits. Wags already reads it
  on every turn; its size is checked against the snapshot's time budget
  (§5's timing rule for a shared reader; CLAUDE.md, the Nov 14 Wags
  timeout).
- Wags stays read-only: no new proposal tools in 6.5.

---

## 8. Data (one migration, the next free number at build time)

`db/100` unless M5's Dec 3 drop is written first; re-read "Next new file"
in CLAUDE.md and reserve it on main in its own commit before writing.

| Table | Kind | Key columns |
|---|---|---|
| `style_ref_marks` | append-only | `inbox_item_id`, `on` (bool), `created_at`. The newest per item wins; `v_style_refs` lists the current references |
| `style_dna` | append-only | `version` (by trigger), `summary`, `palette` jsonb `[{name, hex}]`, `silhouettes` text[], `staples` text[], `sources` jsonb (counts), `model`, `ai_usage_id` |
| `fit_builds` | append-only | `extraction_id`, `style_dna_id` (nullable), `rows` jsonb `[{item_id, piece_id\|null, alternates[], reason}]`, `model`, `ai_usage_id` |
| `fit_build_choices` | append-only | `build_id`, `item_id`, `piece_id` (nullable), `excluded` (bool). The owner's edits on the Build page; the newest per (build, item) wins. A `piece_id` must be an owned or want piece in the item's slot (trigger) |
| `colour_checks` | append-only | `fit_version_id` (nullable: an unsaved board), `piece_ids` int[], `style_dna_id`, `result` jsonb (verdict, summary, pieces, fixes), `model`, `ai_usage_id` |

- RLS on all five: owner select; owner insert on `style_ref_marks`,
  `fit_builds`, `fit_build_choices` and `colour_checks` (the web writes them under the owner's
  session); `style_dna` written by the worker only. Anon nothing;
  `valemont_readonly` select. `is_test` on each, from the marked e2e
  helpers (the db/027 pattern). TRUNCATE-guarded.
- `ctx_fitlab()` replaced (§7).
- The queue trigger for `style_dna` on `style_ref_marks`, `pieces`
  (insert, status change) and `fit_versions` (insert): one pending job at a
  time, the debounce and the daily cap enforced in SQL.
- The usual guard: the rolled-back self-test DO block, INSERT tuples
  checked, a scratch PG 17 run with mutations, and `ctx_fitlab` timed on a
  production copy before the paste (§5).
- No storage policy change: the colour-check image is never stored, and
  references use the existing `uploads/` path.

---

## 9. Done when (the owner ticks; replaces `fitlab_plan.md` §6's 6.5 lines)

- [ ] A reference uploaded in the app is marked as one, detected, and
      **Build a fit from this** shows each piece matched to a Rack piece
      (same slot, with a reason) or "nothing in your Rack"
- [ ] Find on an unmatched row returns shops; Save to Rack from there makes
      it the row's choice; no search runs without a tap
- [ ] **Open on the table** lays the chosen pieces out, and the fit saves
- [ ] **Check colours** on a fit gives a verdict and notes; a fix points at
      a same-slot Rack piece when one exists, and tapping it swaps the
      piece on the board
- [ ] Style DNA appears after 3 references and 3 Rack pieces, and changes
      after new saves (MASTER_PLAN Chat 6 item 4's done-when)
- [ ] Style DNA rebuilds at most 4 times a Chicago day (tested)
- [ ] Ask Wags about this fit answers with the fit in view
- [ ] A month's projection from real `ai_usage` is inside the $20 budget
- [ ] The migration applied and verified, recorded the same session; the
      live suite and the screenshot gate (phone and desktop, both themes)
      green

---

## 10. Cost (placeholder volume, §0.8; corrected from `ai_usage` after a month)

| Action | Model | $ each | A month |
|---|---|---|---|
| Detect a reference (existing call) | Sonnet | ~$0.013 | 20 refs: ~$0.26 |
| Build from a reference | Sonnet, text | ~$0.011 | 15: ~$0.17 |
| Colour check | Sonnet, image | ~$0.010 | 30: ~$0.30 |
| Style DNA rebuild | Sonnet, text | ~$0.014 | at most 4 a day; ~30 in practice: ~$0.42 |
| Finder | SerpApi | 1 search a tap | inside the 250 free, the guard unchanged |

About **$1.15 a month**, on top of 6.1–6.4's ~$1.10. Inside $20 at many
times the volume.

---

## 11. Left to the builder

- Exact prompts (within §4–§6's rules), schema field names, and the zod and
  Python output schemas.
- Page layout and components, within the design tokens; reuse `FindIt`,
  `PieceCard`, the board and `exportFit()` rather than copies.
- How the board takes `?build=`: making `BoardStart.fitId` nullable and
  laying out with `nextSpot()` is the suggested route.
- Whether the colour-check panel is a sheet or inline, on phone and desktop.
- Test split: `tests/` for the worker job and its debounce math;
  `tests_live/` for the migration's SQL (each test reads its own rows);
  `test:unit` for validation of model output (ids not in the candidates
  dropped, a fix's slot enforced); an owner e2e spec on the mock model.
- The e2e mock for the two web calls (the `WAGS_MOCK` pattern: only when
  `VERCEL` is unset).

---

## 12. Built and checked (2026-12-01)

- **db/100** (`db/100_fitlab_style.sql`), on a scratch PG 17 holding
  production's public schema (dumped as `valemont_readonly`), roles, `auth`
  and storage stubbed with the three dashboard policies:
  - passes as one transaction, and on a re-paste;
  - **32 mutations, 31 red** (each guard, CHECK, grant, policy, the cap, the
    debounce, the test-row rule and the late-detection trigger removed one at
    a time); the green one (10 recent fits instead of 5) is caught by
    `Style100.test_ctx_fitlab_lists_the_5_latest_fits`;
  - 38 INSERT tuples checked against their column lists;
  - `ctx_fitlab` on production's Fit Lab rows, JIT off, three runs: db/096's
    6.35 / 0.42 / 0.52 ms, db/100's 4.44 / 1.07 / 1.03 ms;
  - `tests_live.test_fitlab_sql.Style100` **10/10 there** (the cap, the
    debounce, the slot rule, the check's shape, ctx_fitlab, and the worker
    job end to end on its own rolled-back rows).
- **Worker:** `tests/` 1,777 OK (`test_fitlab_style_dna` 7 new).
- **Web:** tsc, lint (tokens, contrast, the key checks) and `pnpm build`
  clean; `test:unit` **381 passed** (`fitlab-style-unit` 20 new); logged-out
  `pnpm test:e2e` 115 passed, 367 skipped (owner-only).
- **Not run (pending):**
  - the paste, then `tests_live` on production (`Style100` and the full
    metered gate);
  - `e2e/fitlab-style.spec.ts` (owner; run `fitlab-rack.spec.ts` first for
    test pieces) and `e2e/screens-fitlab-65.spec.ts` (the screenshot gate);
  - a real build, colour check and Style DNA rebuild (they need real
    references and Rack pieces; production has none yet);
  - §9's ticks.
- **Final review (fresh reviewer, Dec 1):** no critical findings. Fixed,
  each with a test that failed first: Style DNA re-queued when a marked
  reference's detection lands late (db/100 `extractions_style_dna`); a link
  already on the Rack as an archived or other-slot piece says why instead of
  a false "saved"; more than 8 palette colours keeps the first 8; the web
  counts references as the worker does (only those with a worn item);
  ctx_fitlab lists 5 recent fits (§7).
- **Deploy order (binding):** paste db/100 BEFORE merging. The Rack, Inspo,
  fit, build and Style DNA pages read db/100's tables and fail without them,
  and Vercel deploys on merge. Between the paste and the worker's deploy, a
  queued `style_dna` job fails "no handler" on the old worker (logged,
  harmless; the next change queues a new one).
- **After the paste (Dec 1):** db/100 applied 18:57:04 UTC and verified
  (CLAUDE.md, Migrations); `tests_live.test_fitlab_sql` on production 23/23;
  the metered merge gate 598 tests, 0 failures, 0 skipped, ~3.79 MB.
