# Fit Lab Phases 6.3 and 6.4: the board, Fits, and the finder

**Status: MERGED and deployed 2026-12-01 (owner's go that day: "go ahead
and knock out 6.3 and 6.4"); not closed until the owner ticks §6.** PR #167,
merge `25cfa07`, 07:27:25 UTC. db/099 applied 07:22:20 UTC and verified
(CLAUDE.md, Migrations). Parent plan: `docs/fitlab_plan.md` (§0 holds the
owner's decisions; §0.14 picked B, the table / flat lay; §0.23 records this
build). 6.1, 6.1b and 6.2 are live.

**Scope calls made at the start (owner's go, Dec 1):**
1. One migration, db/099, for both phases. M5's Dec 3 drop takes the next
   free number when it is written: `db/100`.
2. 6.3 ships the free flood-fill cutout only. The AGPL model fallback
   (owner-approved, Nov 30) is its own follow-up PR: about 40 MB of model
   files and a CSP change.
3. 6.4 needs a SerpApi account and key from the owner (§3). Until the key
   is set, the finder says "not set up".

---

## 1. What 6.3 delivers

- **The board** (`/lookbook/fits/new`, `/lookbook/fits/[id]/edit`):
  - The table (owner §0.14: B) on a choice of five grounds: Linen, Slate,
    Clay, Night or Wood (the design tokens).
  - Tap a Rack piece to lay it down, and drag it to move it. The bar under
    the table makes the chosen piece smaller or bigger, turns it, brings it
    to the front or back, cuts it out, or removes it.
  - Arrow keys nudge the chosen piece (Shift moves it further), and Delete
    removes it.
  - A screenshot piece shows only its crop.
- **Cutouts:**
  - A flood fill from the edges clears a plain ground. It runs in the
    browser on the piece's photo (or its crop), at most 900 px.
  - The PNG goes to `pieces/<uuid>/cut-0.png` (the existing "fitlab owner
    pieces" policy) and is recorded in `piece_cutouts`.
  - A busy photo isn't cut: the four corners must agree, and 5–92% of the
    picture must clear. The message says so, and the piece stays a photo.
- **Fits:**
  - Saving calls `fit_save()`: a new fit, or the next version of one.
  - A version is never changed. Each keeps:
    - the layout;
    - **the slot each piece filled** (taken from the piece by the database,
      §0.14a);
    - the total, when every piece has a price in one currency;
    - the size profile in force.
  - Name, occasions (up to 6) and seasons are tags on the fit.
  - A fit is archived, never deleted.
- **The gallery** (`/lookbook/fits`): every fit as its latest table, with
  filters by season, occasion and archived.
- **A fit's page:** the table, its pieces with their slots, the total,
  every version (`?v=` shows an old one), Edit (the latest only), and
  Archive/Restore.
- **Export:**
  - The shown table drawn to a 1200 × 1500 PNG in the browser, on the
    ground's colour.
  - On a phone it opens the share sheet (save to Photos); otherwise it
    downloads.
- **Nav:** Fits sits under the Lookbook, beside Inspo and Size profile.

## 2. What 6.4 delivers

**Find it**, on every Inspo item:
- **This exact item:** Google Lens through SerpApi, on **the item's crop
  only**, never the whole screenshot (plan H3).
  - The browser cuts the crop from the screenshot and uploads it under
    `uploads/`.
  - The server signs it for 5 minutes and passes that link to Lens.
  - If the crop can't be made, the search is refused, not widened.
- **Similar ones:** Google Shopping on the item's brand guess, colour,
  material and kind. "big and tall" is added when the size profile has a
  tall top or a 3XL-and-up letter.
- **Each result:**
  - opens the shop in a new tab;
  - **Check my size** reads the page like a pasted link and marks it
    against the profile (nothing is saved);
  - **Save to Rack** opens the Rack with the link filled in, read on tap.
- **The guard ($0):**
  - Before any search, SerpApi's free account endpoint reports the searches
    left. The finder **refuses at 25 or fewer**. A count it can't read
    also refuses: it fails closed.
  - Every call is recorded in `serp_calls`, with the searches left and any
    error.
  - One push a month (`serp_quota`) is sent once 200 have been used.
  - A search from the last 30 days on the same key is reused at no cost.
    The exact lane is keyed on the item and its box; the similar lane on
    its query.
- **Nothing buys anything.**

## 3. What it needs from the owner

1. **Paste db/099** in the SQL Editor. No new storage policy is needed:
   section 0 asserts the same three policies as db/098.
2. **A SerpApi account, free plan** (no card):
   - sign up at serpapi.com;
   - copy the key from the dashboard's "Api Key" page;
   - in Vercel, add `SERPAPI_KEY` to Production (and Preview if you want
     the finder there), marked Sensitive;
   - never on Railway, never `NEXT_PUBLIC_`.

   A new variable reaches only new deployments, and this PR's merge is one.
   Without the key, everything else works and the finder says "not set up".

## 4. Built and checked (2026-12-01)

- **db/099**, on a scratch PG 17 at db/098 with the three policies stubbed:
  - it passes, and on a re-paste;
  - **23/23 cases as expected**;
  - 13 INSERT tuples checked;
  - `tests_live.test_fitlab_sql` 13/13 there (`FitsAndFinder` new).
- **Web:**
  - tsc and lint clean (tokens, contrast, the secret-key check);
  - `pnpm build` clean (the four Fits routes);
  - `test:unit` **363 passed** (12 new in `e2e/fitlab-fits-unit.spec.ts`:
    the cutout, the board's clamps, the finder's normalizers, the query,
    the cache keys and the quota rule).
- **Production (Dec 1):**
  - db/099 pasted 07:22:20 UTC; `tests_live.test_fitlab_sql` 13/13 there.
  - Deployed: GitHub deployment statuses `success` for Vercel Production
    (07:28:34 UTC) and Railway (07:27:49 UTC). The worker's boot runs were
    at 07:27:57 UTC, and every `job_health` row read ok with 0 failures at
    17:33 UTC.
  - `SERPAPI_KEY` is on Vercel Production (read by name only). It was
    created at 07:25:31 UTC, before the 07:27:30 UTC production build, so
    that build carries it.
  - 0 rows in `fits`, `piece_cutouts`, `serp_calls` and `finder_searches`
    as of 17:33 UTC: nothing has been used yet.
- **Not run (pending):**
  - `e2e/fitlab-fits.spec.ts` (owner; it needs a test piece, so run
    `fitlab-rack.spec.ts` first);
  - a real SerpApi search (the key is set);
  - the cutout and the export on the phone. The storage host answers
    `access-control-allow-origin: *` (checked Dec 1 on a signed path's
    400), so canvas reads should work; not seen on a real image yet;
  - the screenshot gate.

## 5. Cost

| Action | Cost |
|---|---|
| Board, cutout, export | $0 (in the browser) |
| A finder search | 1 of SerpApi's 250 free a month; a repeat within 30 days is free |
| Check my size | $0 when the page is readable; about $0.001 on the Haiku fallback |
| Storage | a cutout ~100–400 KB; a Lens crop ~30–80 KB |

## 6. Done when (the owner ticks)

- [ ] A fit is laid out from Rack pieces on the table, saved, edited, and
      both versions stay
- [ ] Each version lists the slot each piece filled
- [ ] A product photo on a plain ground cuts out; a busy one says so
- [ ] The export saves a PNG of the table to the phone
- [ ] "This exact item" and "Similar ones" return shops for an Inspo item;
      Check my size and Save to Rack work on a result
- [ ] The finder refuses at the floor (seen on the `serp_calls` count)
- [ ] The migration applied and verified, recorded the same session; the
      live suite and the screenshot gate green
