# Fit Lab and the Inspo Extractor: Step 0 plan

Status: **Step 0 answered by the owner 2026-11-30 (§0).** Nothing is built
and no schema is written. Written 2026-11-30 in worktree `chat6-fitlab`
(base `32d51df`). Next: the `/design` mockups, then stop for the owner's
pick.

---

## 0. The owner's answers (2026-11-30): binding

1. **Retailers:** Depop, Grailed, SKIMS, DXL, Polo (Ralph Lauren), ASOS,
   SSENSE, Farfetch are the main ones. "Being a big guy I look all over for
   clothes." So the ladder must work on unknown sites too, not only on a
   fixed list. The probe of these eight is in H2.
2. **Images:** `C:\Users\12563\Pictures\fitlab` (outside the repo):
   `\refs` holds 10–20 style references, `\tests` holds 10 test
   screenshots. Never committed.
3. **Categories:** Fits, Watches, IG Aesthetic, Spaces, Gear (electronics
   and objects). More can be added in the app.
4. **Watch (A5): in scope ONLY for retailers the server can actually
   re-check.** Daily, *want* pieces only, at most 3 pushes a day. Which
   retailers qualify is in H2. A piece from any other retailer shows no
   Watch toggle, with the reason.
5. **Owned-closet photos:** later, after the rest ships.
6. **Names:** Fit Lab and Inspo Extractor.
7. **Spend: $0.** The guard refuses at the floor.
8. **Volume:** the placeholders stand (60 links, 30 screenshots, 60
   designer turns, 15 critiques a month). Correct them from real usage
   after a month.
9. **iOS Shortcut:** yes.
10. **Inbox credential (D1): neither option as first written.**
    - **No function that `anon` can run.**
    - `/api/inbox` verifies a hashed, revocable Shortcut token stored in a
      table, then writes with a **new dedicated secret key read only by
      that route** (`SUPABASE_INBOX_KEY`). The watchdog key is never
      reused.
    - The change to the secret-key rule is recorded in CLAUDE.md §5.
    - **Is an anon function needed? No.** The route already holds the
      dedicated key, so it can read `inbox_tokens` itself (a secret key
      bypasses RLS). It compares the sha256 of the presented token, checks
      `revoked_at` and the rate limit, and writes the `inbox_items` row and
      the Storage object with that same key. Nothing on the anonymous path
      touches the database except through this route.
11. **Designer principles:** all five confirmed (fit first, structure over
    cling, long lines, scale, honest critique).
12. **Background removal:** flood-fill first; the AGPL model as the
    fallback is acceptable, because this is a private, single-user app.
13. **MASTER_PLAN Chat 6 item 3's checklist line** now reads "a screenshot
    or a shared image lands in the Lookbook."
14. **Board layout: B, the table (flat lay). Final pick (owner,
    2026-11-30)**, after reviewing both on the Preview deployment (A was
    the provisional pick). Two binding conditions:
    - **14a. Every piece carries its slot in the data model** (`head`,
      `outer`, `top`, `bottom`, `shoes`, `accessories`), even though B
      lays nothing out by slot. That way a column view can be added later
      without a migration.
      - `pieces.slot` is NOT NULL, with a CHECK over those six values.
        It is set at ingest (the vision or ladder category, mapped) and
        can be edited by the owner.
      - Every item in a `fit_versions.layout` also stores the slot it
        filled when the fit was saved.
      - So a column view is a new page reading the same rows.
    - **14b. The designer's critique explicitly covers proportion and
      length on the owner's frame**, because the flat lay will not show
      it.
      - The critique's structured output has a required
        `proportion_and_length` section, read against the size profile:
        hems and the trouser break, sleeve length, rise, the
        shoulder-to-hem line, and scale against the frame.
      - A critique without it is invalid and retried once, then refused
        loudly; a test proves it.
      - This needs the frame itself in the size profile (Phase 6.1
        question Q1).
15. Depop and Grailed: Safari share only, no Watch (single-item resale;
    H2).
16. **Phase 6.1 plan APPROVED (owner, 2026-11-30)**, with these answers
    (`docs/fitlab_phase61.md` §2):
    - **Q1 (the frame):** height is required. A build note, the preferred
      trouser break and a sleeve preference are optional. **No weight
      field.**
    - **Q2:** the vision service runs on the worker, with 1-hour signed
      URLs.
    - **Q3:** the Lookbook stays off the nav until 6.2.
    - **Q4/Q5:** `C:\Users\12563\Pictures\fitlab\{refs,tests,slip}` were
      created on 2026-11-30, empty.
    - **The build does not start yet.**
17. **Migration number: `db/096`, reserved on main** (`0b4d9a2`, its own
    commit; CLAUDE.md "Next new file" is now `db/097`).
    - Before reserving, I checked every worktree (27), remote branch and
      open PR (#155–#158, #160): none held a `db/` file past 095.
    - The only soft claim was PR #158's M5 Dec 3 plan, "db/096 (or the
      next free number)", which takes `db/097`.
    - `db/096` waits for Chat 6's slot, so it may be applied after higher
      numbers (the `db/013` precedent).
18. **The `fitlab` Storage bucket is made in the dashboard, not by
    migration** (owner's question; checked 2026-11-30, read via
    db_inspect):
    - `supabase_storage_admin` owns `storage.buckets` and
      `storage.objects`.
    - `postgres` is not a superuser and not a member of that role. It
      holds INSERT on `storage.buckets`, so a bucket row could be
      inserted, but it cannot `CREATE POLICY` on `storage.objects`:
      Postgres requires the table's owner for that.
    - CLAUDE.md §5 keeps migrations in `public` in any case.
    - So the owner creates the bucket and its one read policy in the
      dashboard (walkthrough: `docs/fitlab_phase61.md` §3 Step 0), and
      `db/096` only asserts both exist, with the bucket private.
    - `valemont_readonly` has no USAGE on the `storage` schema, so
      db_inspect cannot see the bucket. The check is db/096's assertion
      (run as `postgres`) plus a `tests_live` test (also `postgres`).
19. **Build go (owner, 2026-11-30):**
    - **The `fitlab` bucket and its `fitlab owner read` policy were
      created by the owner in the dashboard on Nov 30.**
    - **db/096's storage assertion counts only the policies that reference
      bucket `fitlab`**, not every policy on `storage.objects`.
    - **H4 is skipped:** detection uses **Sonnet** (`claude-sonnet-5-5`).
20. **The Lookbook is on the nav now (owner, 2026-12-01; reverses Q3).**
    - It is a built pillar in Culture that opens Inspo (`/lookbook/inspo`),
      with Size profile (`/lookbook/profile`) beside it.
    - Shortcut inbox stays under Settings.
    - Merge to main approved the same day.
      No Sonnet/Haiku comparison is run, and no `docs/fitlab_h4.md` is
      written. The budget guard's 80% downgrade still applies (calls are
      non-critical).
21. **Screenshots in the app are the main way in (owner, 2026-12-01).**
    - The owner works from screenshots (Pinterest ones included) and doesn't
      share through the share sheet. Phase 6.1b adds "Add screenshots" on
      Inspo (`docs/fitlab_phase61.md` §9; db/097, reserved on main
      `2e8dd74`).
    - The Shortcut stays as an optional extra: kept, never required.
    - Links come in Phase 6.2. A blocked site (SSENSE, Farfetch, Depop,
      Grailed, ASOS) can't be read from the server, and nothing can run
      Safari's capture on the owner's behalf.
    - So 6.2 also reads a product-page screenshot (image, name, price,
      size), which works on every site.
    - Pinterest board sync stays in the Chat 6 plan for later, unchanged.
22. **Phase 6.2 approved and built (owner, 2026-12-01: "go with your
    recommendations, build it").**
    - Links are read in the web app, under the owner's session.
    - The vision call decides whether a screenshot is a product page.
    - A Pinterest link becomes Inspo.
    - The Lookbook opens to the Rack.
    - Up to 4 images are kept per linked piece.
    - Watch stays in 6.6.
    - db/098 is reserved; `docs/fitlab_phase62.md` holds the build record.
23. **Phases 6.3 and 6.4 built together (owner, 2026-12-01: "go ahead and
    knock out 6.3 and 6.4").**
    - One migration, db/099, for both. M5's Dec 3 drop takes the next free
      number: `db/100`.
    - The cutout is the free flood fill only. The AGPL model fallback is
      its own follow-up PR.
    - The finder needs the owner's free SerpApi key on Vercel
      (`SERPAPI_KEY`). It refuses at 25 searches left, or when the count
      can't be read.
    - Lens gets the item's crop only, on a 5-minute signed link.
    - `docs/fitlab_phase63_64.md` holds the build record.
    - Merged and deployed Dec 1 (PR #167, merge `25cfa07`, 07:27:25 UTC;
      db/099 applied). Open until the owner ticks that file's §6.
24. **Phase 6.5 reshaped and approved (owner, 2026-12-01; "build it").**
    - The designer becomes: build a fit from a reference image (Rack pieces
      in the same slot first, owned before want; the finder on a tap), a
      stylist's colour check on any fit, and Style DNA. Follow-up questions
      go to the existing Wags (approach C; no Fit Lab chat).
    - **§0.14b is retired:** no required proportion-and-length critique.
      Height stays in the size profile.
    - References are uploaded in the app; the `
efs` folder (§0.2) is
      retired.
    - The colour check reads the board's image from the web (the one
      exception to §0.16 Q2), sent inline and never stored.
    - Style DNA rebuilds 20 minutes after a change, at most 4 a Chicago day.
    - db/100; `docs/fitlab_phase65.md` holds the design and build record.

Where it sits: both features fold into Chat 6 (the Lookbook and the vision
service). The sequence stands (owner, Nov 2): 8 → 9 → 10–12 → 6 → 13. This
plan can sit ready until Chat 6's slot, unless the owner moves it.

Every finding below is marked **verified** (read from a primary source or
measured here, with the date), **reported** (a vendor's or third party's
claim, not checked) or **pending** (needs the owner's input or a test that
has not run).

---

## 1. Questions for the owner (answered 2026-11-30: §0)

1. **Retailers (H2).** The ~20 sites you actually buy from, as URLs. Include
   the big-and-tall ones, the streetwear brands, and any marketplace
   (Grailed, eBay, StockX, Amazon). Section 3.2 probed a placeholder set I
   picked, and it is only a placeholder.
2. **Images.** 10–20 reference images of your style, which seed Style DNA
   and the designer. Also 10 test screenshots for H4: about 4 fits, 3
   rooms, 2 desk setups and 1 of anything else. Where should they go: a
   folder you name on this machine, kept out of git?
3. **Lookbook categories** beyond Fits. The brief names Watches, IG
   Aesthetic and Spaces. Which ones, and does non-apparel from the
   Extractor (lamps, couches, electronics) land in Spaces and Gear, or in
   categories you name?
4. **Watch (A5).** Is it in scope? If yes, how often should it re-check
   (proposed: once a day, and only for pieces marked *want*), and what is
   the push cap (proposed: at most 3 a day, one per piece per event)?
5. **Your own closet.** Are photos of clothes you already own in scope now,
   or later?
6. **Names.** Keep "Fit Lab" and "Inspo Extractor", or use other names?
7. **Spend.** Section 4 puts the whole plan on free tiers. SerpApi's free
   plan is 250 searches a month. Is $0 the rule, or will you approve
   SerpApi Starter ($25 a month for 1,000) if the free plan runs out? My
   recommendation: $0, and the guard refuses at the floor.
8. **Volume.** Your expected month: links saved, screenshots extracted,
   designer messages. The cost table (§5) uses placeholders: 60 links, 30
   screenshots, 60 designer turns and 15 critiques.
9. **The share path (H1).** Is an iOS Shortcut in the share sheet
   acceptable as the way to send links and images? It is a one-time
   install, from a link the app gives you.
10. **Inbox credential (§3.1, decision D1).** It needs either a function
    that `anon` can execute, or a second Supabase secret key used by one
    route only. Which do you choose? My recommendation is given with D1.
11. **The designer's principles (§2 of the brief).** Confirm, edit or
    overrule each: fit first, structure over cling, long lines, scale,
    honest critique. I will not guess them.

---

## 2. Push-backs on the brief (where the evidence disagrees with it)

1. **"The app pulls the images from the sites" mostly fails from a
   server.** On 2026-11-30, from this machine (a home IP, not Railway),
   kith.com, stussy.com, bape.com, fearofgod.com, aimeleondore.com and
   jjjjound.com returned **403 with a Cloudflare challenge**
   (`Server: cloudflare`, `Server-Timing: chlray`). That happened on the
   homepage and on `/products.json`, to a plain HTTP client with an iPhone
   Safari User-Agent. Railway's datacenter IP will not do better.
   **Change:** the primary ingest runs **in the owner's own Safari**,
   through the Shortcut's "Run JavaScript on Webpage" (§3.1). The worker's
   ladder stays as the fallback for a link that is pasted in the app.
2. **"Out-of-size results hidden by default" would hide most results
   wrongly.** A search result's per-size stock can be read only by fetching
   its page, and the 403 rate above says most of those fetches fail.
   **Change:** each result shows *in your size*, *not in your size* or
   *size unknown*. Only a confirmed *not in your size* is hidden by
   default. H7's rule ("unknown is never in your size") is unchanged.
3. **Google Lens no longer has a Products tab.** SearchAPI's docs say: "As
   of October 7, 2026, Google Lens no longer has a Products tab"
   (verified on the docs page, 2026-11-30). SerpApi's exact matches carry
   a price "for some matches" only. **Change:** the *exact* lane finds the
   item and its source. The *similar* lane (Google Shopping) is the one
   that reliably carries prices.
4. **Instagram shares a link, not an image.** Getting an image out of an
   Instagram post link means scraping Instagram, which is blocked and
   against its terms. **Change:** MASTER_PLAN Chat 6 item 3's done-when
   should read "a screenshot shared from Photos, or an image shared from
   any app that shares images, lands in the Lookbook tagged and
   categorized" (H1).
5. **§5 item 5 asks for mockups "under /design or a gated route".** That is
   code, and Step 0 is no code. **Change:** the low-fidelity layouts are
   in §7 as text. The `/design` mockups with test data are the first task
   after approval.

---

## 3. Assumptions H1–H8

### H1. Sharing on iOS: **confirmed** (the limitation stands)

- WebKit bug 194593, "Add support for Web Share Target API": status
  **NEW**, unassigned, filed 2019-02-13. The last comment (2026-05-23) is
  still asking for it. A 2026-03-29 comment: "WebKit ships Web Share so my
  PWA can share content... but … still can't receive any back." (verified,
  2026-11-30). MDN marks `share_target` "Limited availability".
- **Apple's own Shortcuts guide (verified):** "Run JavaScript on Webpage"
  takes "an active Safari webpage" from the share sheet (Safari,
  SFSafariViewController or ASWebAuthenticationSession). It returns data
  through `completion(result)`. It must be enabled once in Shortcuts'
  Advanced settings, and it has a time limit.

**Design: the "Send to Valemont" Shortcut, three inputs:**

| Shared from | What the Shortcut does | What the endpoint receives |
|---|---|---|
| Safari, on a product page | Runs JS in the page: reads JSON-LD `Product`/`ProductGroup` and the OG tags; on Shopify it also does a same-origin `fetch(location.pathname + '.js')`, which returns every variant with its `available` flag. The fetch passes Cloudflare because it is the owner's own browser session. | `{kind:'page', url, jsonld, og, shopify}`, capped at 256 KB |
| Any app that shares a URL (a retailer app, Messages) | Posts the URL | `{kind:'url', url}`. The worker's ladder then runs (it may be blocked: shown as such) |
| Photos, a screenshot, an image from any app | Converts to JPEG, resizes the long edge to 1568 px, then posts | `{kind:'image'}` plus the bytes. The resize keeps the request under Vercel's 4.5 MB function body limit (**reported**; check at build) |

**The endpoint, `POST /api/inbox`:**
- Authorization is `Bearer <token>`. The token is 32 random bytes, shown
  once in Settings when it is created. It is stored only as its sha256 in
  `inbox_tokens`, with a label, `created_at`, `revoked_at` and
  `last_used_at`. Revoking it takes one tap. It is never the owner's
  session.
- At most 20 requests in 10 minutes per token (the db/077 pattern), and 5
  MB per request.
- It writes an `inbox_items` row and returns 202 within about a second.
  The work runs on the worker through `job_queue`, so "lands in the Rack
  within a minute" is the worker's 10 s poll plus the ingest.
- **D1, DECIDED by the owner, 2026-11-30 (§0.10):** no anon-executable
  function; the route verifies the hashed token itself, with a new
  dedicated secret key `SUPABASE_INBOX_KEY` read only in `/api/inbox`, and
  writes with it. `check:secret-key` gains this one route-to-key pairing at
  build. The two options below are kept as history. The route must (a)
  check the token and insert
  the row, and (b) for images, write to Storage. Two shapes:
  - **(i), recommended:** a SECURITY DEFINER `inbox_submit(token, payload)`
    that only `anon` may execute. It checks the hash, the rate limit and
    the size, and it is the one grant `anon` holds. Image bytes go to
    Storage through a signed upload URL, created by a second secret key
    (`SUPABASE_INBOX_KEY`) that is read only in `/api/inbox`. That means
    extending `check:secret-key` to this one route.
  - **(ii):** the existing watchdog secret key, reused in a second route.
    That is simpler, but it breaks the rule that `SUPABASE_SECRET_KEY` is
    read only in `/api/watchdog`.
  - Both shapes widen today's rule. Supabase secret keys are full-access
    and cannot be scoped (**reported**; check at build), which is why (i)
    keeps the key to a single route.
- Inside the app, no Shortcut is needed: a paste box, the camera-roll
  picker, and paste-an-image on desktop.

### H2. Link extraction: **cannot tell yet** (needs the owner's list), with one hard finding

- **Placeholder probe, 2026-11-30, from this machine** (HTTP only, no
  browser; iPhone Safari User-Agent):

  | Site | Homepage | `/products.json` | Notes |
  |---|---|---|---|
  | kith.com, stussy.com, bape.com, fearofgod.com, aimeleondore.com, jjjjound.com | 403 (Cloudflare challenge on the 3 checked) | 403 | Every Shopify-looking site blocked |
  | destinationxl.com | 200 | redirect | Product links are rendered by JS (none in the HTML) |
  | nike.com | 200 | redirect | Not Shopify |
  | kingsizedirect.com | no answer | redirect | |

  **Hit rate per ladder step from a server: 0 of 9 placeholder sites gave
  a product through steps 1–3 by plain HTTP.** That is a placeholder set
  and a home IP; Railway was not tested.

- **The owner's eight retailers, probed 2026-11-30** (from this machine, a
  home IP; plain HTTP with an iPhone Safari User-Agent; one product page
  each where one was reachable):

  | Retailer | Homepage | Product page and per-size stock | Server can re-check? (A5) |
  |---|---|---|---|
  | **SKIMS** | 200 (Shopify behind Cloudflare, passed) | 200. JSON-LD `ProductGroup`, 9 variants, each with `availability` (sample: XS InStock, S–XL OutOfStock, 2X–5X InStock) and price. `/products/<h>.js` 404 (headless storefront) | **Yes** (ladder step 2, JSON-LD) |
  | **Ralph Lauren (Polo)** | 200 (Cloudflare, passed) | 200. No Product JSON-LD. An embedded `availability-map` lists `primarysize` with `orderable` per size for the selected colour (sample: 8–18 true, 20 false) | **Yes, with a site parser** (one small per-site reader, tested on a saved page) |
  | **DXL** | 200 (Akamai, passed) | 200 on the owner's link (probed 2026-11-30 with the ad-tracking parameters stripped). JSON-LD `ProductGroup`, 5 variants, each with `availability` (sample: 12–16 InStock) and price ($42). Each size is a schema.org `SizeSpecification` object (`name` "13", US men's), which the normalizer must read. `robots.txt` does not disallow `/p/` | **Yes** (ladder step 2, JSON-LD) |
  | Depop | 403, Cloudflare challenge (`robots.txt` also 403) | blocked | **No, by design (owner, 2026-11-30):** single-item resale, so there is no size restock to watch. Safari share only |
  | Grailed | 403, Cloudflare challenge | blocked | **No, by design (owner, 2026-11-30):** single-item resale. Safari share only |
  | SSENSE | 403, Cloudflare challenge | blocked | No: Safari capture only |
  | Farfetch | 403, Akamai (`robots.txt` also 403) | blocked | No: Safari capture only |
  | ASOS | no answer within 20 s (home and `robots.txt`) | blocked | No: Safari capture only |

  **So Watch qualifies today for SKIMS, DXL and Ralph Lauren (with its
  parser).**
  This list is **provisional until it is re-run from Railway** in Phase
  6.2: a datacenter IP is usually treated worse than a home IP. Only a
  retailer that passes from Railway gets the Watch toggle. The check is
  repeated weekly, and a retailer that starts failing loses Watch with a
  notice, never silently.
- **Resale (Depop, Grailed): Safari share only, no Watch (owner,
  2026-11-30).** A listing is one item in one size, so there is no size
  restock to watch. "In your size" is read once, at capture.
- `robots.txt` was read where it answered (SKIMS, Grailed, DXL, RL). Each
  site's product-path rules are checked per domain at Phase 6.2, before the
  worker fetches anything; a disallowed path is never fetched (Safari
  capture only).
- **"I look all over":** an unknown domain runs the generic ladder (steps
  1–4). The per-site parsers (RL first) are for the sites that need them,
  added on evidence.
- **The ladder, revised** (each step is recorded on the snapshot):
  0. **In-browser capture** through the Shortcut (H1), for anything shared
     from Safari: JSON-LD, OG, and the Shopify `.js` variants with
     per-size `available`.
  1. Shopify `/products/<handle>.js`, from the worker.
  2. schema.org JSON-LD, from the worker.
  3. Open Graph, from the worker.
  4. A Claude read of the page text (Haiku, budgeted). It works only if
     the worker got the page at all.
  5. **Blocked:** the row is saved with the URL alone, marked "blocked:
     open it in Safari and share", and the owner can fill it by hand.
  Nothing fails silently: the step reached and the HTTP status are on the
  row.
- **Per-size stock:** readable from Shopify `.js` (`variants[].available`)
  and from JSON-LD `offers[].availability` where a site lists offers per
  size. Counts per size are rarely public. "Available" is a yes or no, not
  a stock level.

### H3. Visual search: **confirmed, with two corrections**

- **SerpApi (verified on its pages, 2026-11-30):**
  - Free plan: $0, **250 searches a month**, 50 an hour. "Only successful
    searches are counted … Cached, errored, and failed searches are not."
    Starter is $25 a month for 1,000 searches.
  - Google Lens: `engine=google_lens`, `type=all|exact_matches|visual_matches`.
    It takes a public image `url`, or an `image_id` from SerpApi's Image
    API. Exact matches carry `price`, `extracted_price` and `in_stock`
    "for some matches".
  - Google Shopping: `engine=google_shopping`, each result with `price`,
    `extracted_price`, `source` (the merchant), `product_link` and
    `thumbnail`.
  - **Account API:** `GET /account.json` returns `plan_searches_left`,
    `total_searches_left` and `this_month_usage`, and "is free of charge
    … not counted toward your monthly quota". The guard reads the
    provider's own count, like the Odds API's.
- **Alternatives:**
  - SearchAPI.io: 100 free requests, no card; it reads as one-time
    (verified page, recurrence not stated). It has `google_lens` and
    `google_shopping`.
  - Bright Data: "5K requests … per month", no card (**reported**, vendor
    page). It is a proxy-style Lens scrape, with no price field stated.
  - Bing Search APIs, including Visual Search: retired 2025-08-11
    (verified: Microsoft lifecycle notice).
  - Google Custom Search JSON API: closed to new customers (**reported**
    by the brief's secondary source; not re-checked).
- **The crop has to be reachable by URL.** Lens takes a URL or an
  `image_id`, never raw bytes. Plan: a short-lived (5 min) signed URL on
  the private bucket for the crop alone, never the whole screenshot. The
  alternative is SerpApi's Image API upload (pending: does it cost a
  search?).
- **Guard:** the shape of `odds_api_calls` / `odds_api_usage()`.
  `serp_calls` is append-only and records the `total_searches_left` the
  Account API reports. Before a call: refuse when 25 or fewer remain; push
  once when 200 of 250 have been used. Never call per detected item: only
  when the owner taps one, and then one exact plus one similar call. Each
  (crop hash, lane) result is cached 30 days, so a repeat tap is free. At
  the placeholder volume, 30 screenshots × 3 taps × 2 lanes = **180 a
  month: inside 250, with ~70 to spare**. Size checks on results do not
  use SerpApi.

### H4. Detection quality: **cannot tell yet** (needs the 10 screenshots)

- **Verified from Claude's docs (2026-11-30):** an image costs ⌈w/28⌉ ×
  ⌈h/28⌉ tokens. Standard-tier models cap the long edge at 1568 px;
  high-resolution-tier models allow 2576 px and 4784 tokens. The
  coordinates guide says to resize the image yourself before sending it,
  so the returned boxes match the image Claude saw. Plan: resize to 1568
  px in the browser and store the boxes normalized to 0–1000.
- A 1170×2532 iPhone screenshot at 1568 px is ~724×1568, or **1,456 image
  tokens**.
- **The test, once the images arrive:** run the same prompt and JSON
  schema on Sonnet 5.5 and Haiku 5.5 over the 10 screenshots. Report per
  image: items found against the items you mark as wanted (recall),
  attribute errors, box usefulness (does the crop contain the item: yes,
  partly, no), $ and latency. Cost is ~$0.012 a screenshot on Sonnet
  and ~$0.001 on Haiku (§5); the whole test is under $0.20. Choose the
  tier on the result, not in advance.
- Boxes are approximate by design. A box can be nudged before search, and
  the nudge is a new row, not an edit of the detection (§4).

### H5. Background removal: **partly confirmed, quality and time pending**

- `@imgly/background-removal` runs in the browser (onnxruntime-web, WASM
  or WebGPU). Its smallest quantized model is ~40 MB, which "sometimes
  shows artifacts" (README, **verified**). **The license is AGPL.** For an
  owner-only private app it is usable, but it is a license with
  obligations, so it is flagged for the owner. BRIA RMBG-2.0 is CC BY-NC
  4.0 (**reported**).
- **Proposed order, cheapest first:**
  1. A canvas flood-fill from the corners for product shots on a plain
     white or grey ground (most retailer packshots). No bundle, a few ms.
  2. The model, only when the flood-fill leaves too much edge. It is
     loaded lazily on the Board alone, its assets are self-hosted (not
     unpkg), and it is never in the service-worker precache.
  3. Done **once per image**. The cutout is uploaded to Storage and never
     recomputed.
- **CSP:** `script-src` gains `'wasm-unsafe-eval'` (onnxruntime). Whether
  `worker-src blob:` is needed too is pending a test.
- **Pending:** quality and time on the phone for 5 product images, both
  methods.

### H6. Images and storage: **confirmed as a design, bytes are estimates**

- Hotlinking: retailer CDNs can refuse a foreign referrer, and a hotlink
  leaks the app's origin. The current CSP `img-src` allows only TMDB and
  ESPN, so hotlinks would need a new origin per retailer. **Cache instead.**
- **Per piece:** the primary image at 1200 px WebP (~120 KB), its cutout at
  1200 px WebP with alpha (~100 KB) and up to 3 more at 400 px (~20 KB
  each). That is **~280 KB a piece, ~280 MB per 1,000 pieces**
  (**estimate**; measure on 20 real pieces before committing). A
  screenshot at 1568 px WebP is ~250 KB.
- **Budget:** Supabase Free Storage is 1 GB (MASTER_PLAN §4). The props
  archive will hold ~34 MB by week 18. At 1,000 pieces Fit Lab is about a
  third of the tier. Rule: a piece deleted from the Rack deletes its
  objects. A soft warning at 600 MB.
- **Egress:** a signed URL with `Cache-Control: max-age` set long, and the
  thumbnails on list pages, never the 1200 px images. Storage egress
  shares the 5 GB Free quota with the database (**reported**; check the
  current terms).
- **CSP:** `img-src` gains the Supabase origin (for signed Storage URLs).
- **Signing:** with the owner's session, through Storage RLS on
  `storage.objects` for the bucket. No secret key is needed to read.
- Private bucket `fitlab`, paths `pieces/<id>/<n>.webp`,
  `pieces/<id>/<n>.cut.webp` and `extractions/<id>.webp`. Images are
  copies for private use only; nothing is ever published.

### H7. Size check: **confirmed as needed**; normalizer proposed

A canonical size is `{system, value, tall, big}`, where `system` is one of
`alpha`, `waist_inseam`, `shoe_us` or `hat`:

| Retailer label | Canonical |
|---|---|
| `4XLT`, `4XL Tall`, `4X-Tall`, `XXXXLT`, `4XT` | alpha 4XL, tall |
| `4XL`, `XXXXL`, `4X` | alpha 4XL |
| `4XB`, `4X Big` | alpha 4XL, big |
| `3XLT` vs `3XL` | different sizes: never matched to each other |
| `LT` / `L Tall` | alpha L, tall |
| `44x32`, `44W 32L`, `W44 L32` | waist 44, inseam 32 |
| `44` alone, on a trouser | waist 44, inseam unknown |
| `13`, `13 US`, `13 2E`, `13 W` | shoe 13 (`2E`/`W` gives the width) |
| `7 3/8`, `7⅜`, `XL` on a fitted hat | hat 7⅜ / hat alpha XL |
| `One size`, `OS` | `one_size`: shown as such, never "in your size" |
| Anything else | **size unknown** |

Matching reads the size profile's version in force: a per-brand override
first, then the category rule. A tall flag must match exactly. The table
above is the test file (`tests/test_size_normalize.py` and its TS twin,
kept in sync like `pricing.ts`).

### H8. Fit with Chat 6: **confirmed**; one vision service, Style DNA fed

- **Item 1, the vision service,** is the Extractor's detect call. It is
  one module (`core/vision.py`, through `core/ai.py`), schema in and JSON
  out with confidence per field. It has two callers in its first phase,
  as Chat 6's done-when asks: the outfit detect and a test slip.
- **Item 3, uploads and auto-tagging,** uses the same inbox (H1).
  Auto-tagging is the detect call, run on a Lookbook image.
- **Item 4, Style DNA,** reads the Rack (owned and want), saved fits,
  reactions and the owner's reference images. The designer reads Style
  DNA. It is not a second profile.
- **Item 2, Pinterest/RSS,** is independent and slots in where it fits.

---

## 4. Data model draft (draft only; no migration is written)

No table here is a money table in the CLAUDE.md §1 sense (retail prices
are information, not positions), so none carries `mode`. Each carries
`is_test`, written only through a marked e2e helper (the db/027 pattern).
RLS is on everywhere: owner select (plus insert or update where marked),
anon nothing, `valemont_readonly` select. The worker writes through
`DATABASE_URL`.

| Table | Kind | Key columns |
|---|---|---|
| `size_profiles` | **append-only**, versioned | `version` (unique), `profile` jsonb (tops, chest, neck/sleeve, waist, inseam, rise, shoe size and width, hat, per-category fit, per-brand overrides), `created_at`. The latest row is current; a fit version stores the `size_profile_id` it was built under |
| `retailers` | app table | `domain` unique, `name`, `trust` 1–3, `last_step`, `blocked_seen_at` |
| `pieces` | app table: owner may update `status` (want / owned / archived), `category`, `slot`, `notes` only | `canonical_url` unique, `retailer_id`, `brand`, `title`, `colorway`, `category`, **`slot` NOT NULL, CHECK in (head, outer, top, bottom, shoes, accessories)** (§0.14a), `origin` (link / shortcut / extract / closet) |
| `piece_snapshots` | **append-only** | `piece_id`, `fetched_at`, `step` (0–5), `http_status`, `price`, `currency`, `sizes` jsonb `[{label, canon, available}]`, `via`. Price history for Watch |
| `piece_images` | app table | `piece_id`, `sort`, `source_url`, `path`, `cutout_path`, `bytes`, `w`, `h` |
| `fits` | app table (identity only) | `name`, `archived` |
| `fit_versions` | **append-only** | `fit_id`, `version` (unique per fit), `name`, `occasion[]`, `season[]`, `layout` jsonb (`piece_id`, `slot` as filled at save time, x, y, rotation, scale, z: the table's free placement, §0.14), `total` at save time, `size_profile_id`, `created_at`. An edit is a new version |
| `extractions` | **append-only** | `path`, `source` (upload / shortcut / paste), `model`, `ai_usage_id` |
| `extraction_items` | **append-only** | `extraction_id`, `idx`, `kind`, `category`, `attributes` jsonb, `brand_guess`, `confidence`, `box` (0–1000) |
| `extraction_box_edits` | **append-only** | `item_id`, `box`. The newest edit wins; the detection is never changed |
| `finder_searches` | **append-only** | `item_id`, `lane` (exact / similar), `cache_key` (crop hash + lane), `results` jsonb, `serp_call_id` |
| `serp_calls` | **append-only**, TRUNCATE-guarded | `engine`, `ok`, `searches_left` (from the provider), `created_at`. `serp_usage()` is the guard's read |
| `saves` | app table | links an extraction item or search result to a piece or a `lookbook_items` row (MASTER_PLAN §3), so "that lamp from that screenshot" stays reachable |
| `piece_watches`, `watch_pushes` | app table / **append-only** | one push per piece per event (a price drop, a size back) |
| `inbox_tokens`, `inbox_items` | app table (`revoked_at` set once) / **append-only** | as in H1 |
| `ctx_fitlab()` | provider | not a brief section: the size profile, Rack counts, recent fits, Style DNA |

The designer's threads reuse `wags_threads` and `wags_messages` with a
Fit Lab context. Its proposals use the existing Wags proposal pattern.

**Migrations, as of Nov 30 (re-read "Next new file" in CLAUDE.md at build
time; today it says db/096):** (1) size profiles, retailers, pieces,
snapshots and images; (2) fits and versions; (3) the inbox; (4)
extractions, finder and the SERP guard; (5) watch. Each ships the
rolled-back self-test DO block, tuples checked mechanically and a scratch
PG 17 run, and is timed against production's data where it changes a
shared reader (§5).

---

## 5. Cost table

**Claude** (rates from `core/ai.py` PRICING: Sonnet 5.5 $2 / $10 per M in
and out, cache read $0.10; Haiku 5.5 $0.10 / $0.50):

| Action | Model | Tokens (est.) | $ each |
|---|---|---|---|
| Ingest fallback (ladder step 4) | Haiku | 6k in, 400 out | ~$0.0008 |
| Detect a screenshot (H4) | Sonnet / Haiku | 1.5k image + 0.6k prompt in, 0.8k out | ~$0.012 / ~$0.0006 |
| Designer turn, cached | Sonnet | 6k context (cache read), 0.3k in, 0.5k out | ~$0.006 (the first turn of a thread ~$0.02, the cache write) |
| Critique, with the board image | Sonnet | 1.5k image + 3k context, 0.6k out | ~$0.015 |

**A month at the placeholder volume** (60 links, a third falling to step
4; 30 screenshots; 60 designer turns over ~10 threads; 15 critiques):
$0.02 + $0.36 + ~$0.50 + $0.23 = **~$1.10 a month on Sonnet** (~$0.75 if
detection proves good enough on Haiku). It fits inside $20 at several
times this volume. These are estimates: the real figure comes from
`ai_usage` after a week.

**Outside services:**

| Service | Per action | A month (placeholder) | Free quota | Guard |
|---|---|---|---|---|
| SerpApi | 2 per tapped item | ~180 | 250 | refuse ≤ 25 left; push at 200 used; 30-day cache |
| Retailer pages | 1–3 HTTP per ingest or size check | ~150 | n/a | robots.txt honoured; per-domain backoff; `blocked_seen_at` |

**Storage:** ~280 KB a piece, ~250 KB a screenshot. At 60 pieces and 30
screenshots a month, **~25 MB a month**, about 2.5% of the 1 GB a month.

**Nothing in this plan needs a paid tier.**

---

## 6. Phase plan, merged with Chat 6

Each phase closes on the owner's checklist and a screenshot gate (phone
and desktop, both themes).

**6.1 The vision service, the size profile and the inbox.** Detailed
plan: `docs/fitlab_phase61.md` (waiting for the owner's approval).
Keys: none new. The owner creates an inbox token in Settings and installs
the Shortcut, with a walkthrough.
- [ ] The size profile is filled in, saved, edited, and the old version is
      kept
- [ ] The same vision service tags an outfit screenshot and reads a test
      slip (Chat 6 item 1)
- [ ] H4's 10-screenshot comparison is reported, and the owner picks the
      tier
- [ ] A link and a screenshot sent from the iPhone's share sheet each make
      an inbox row; a revoked token is refused

**6.2 Link ingest, the Rack and the image cache.**
- [ ] A product link from a listed retailer becomes a piece with images,
      price and per-size availability, with its ladder step shown
- [ ] A link shared from Safari through the Shortcut lands in the Rack
      within a minute
- [ ] A blocked site says "blocked" and offers the Safari path; nothing
      fails silently
- [ ] The Rack filters by category, colour, retailer, price, "in my size",
      owned and want

**6.3 The Board and Fits.**
- [ ] Build a fit from 4+ pieces, save it, close the app, reopen it: every
      link still opens its product
- [ ] Editing a fit makes a new version; old versions open read-only
- [ ] Cutouts on a token ground; H5's numbers reported; export to an image

**6.4 The Extractor's finder.**
Keys: a SerpApi account and key, with a walkthrough.
- [ ] A fit screenshot and a room screenshot each return chips for the
      items wanted; a box can be nudged
- [ ] Tapping a chip returns an exact lane and a similar lane; apparel
      results are marked in size / not / unknown
- [ ] The SERP guard refuses at the floor (tested) and reads the
      provider's own count

**6.5 Build from a reference, the colour check, Style DNA** (reshaped by
the owner, Dec 1: §0 item 24). Its done-when is `docs/fitlab_phase65.md` §9,
which replaces the designer and critique lines that stood here.

**6.6 Lookbook proper, and Watch.**
Keys: Pinterest (if approved), Unsplash, Pexels.
- [ ] Pinterest boards or RSS; categories; the discovery feed with
      learning (Chat 6 items 2–4)
- [ ] Watch (approved for re-checkable retailers only, §0.4): a price
      drop or a size back pushes once, at most 3 a day; a retailer that
      fails the Railway re-check shows no toggle, with the reason

At the close: MASTER_PLAN §6 Chat 6 and BUILD_BRIEF §7 updated with the
approved scope, including item 3's new done-when (§2.4).

---

## 7. Low-fidelity layouts

**Built 2026-11-30 at `/design/fitlab`** (owner-only; static test data;
`apps/web/src/app/(app)/design/fitlab/`). Fit Lab **A, the column** (the
Board stands the fit up head to shoe, the Rack a thumb drawer) and **B, the
table** (a free flat lay, slots as tags), plus the Extractor (a fit and a
room). Each is shown on the phone and the desktop, in both themes.
**Owner's final pick: B, the table (2026-11-30, §0.14, with conditions 14a
and 14b).** Owner screenshot spec: `e2e/screens-fitlab.spec.ts`. The route
returns a 404 on production (`VERCEL_ENV`), so it is Preview and local
only.
The text sketches below were the Step 0 drafts.

**Phone:** the Rack (`/lookbook/fitlab`), about 40 KB of JSON for 60
pieces, thumbnails by signed URL.

```
┌──────────────────────────┐
│ Fit Lab        [+ link]  │
│ Rack · Board · Fits      │
│ [Tops][Bottoms][Shoes]…  │  chips, 44 px
│ ☑ in my size  want▾  $▾ │
│ ┌────┐┌────┐┌────┐       │
│ │img ││img ││img │       │  3-column grid
│ │$120││$85 ││?sz │       │  "?sz" = size unknown
│ └────┘└────┘└────┘       │
└──────────────────────────┘
```

**Phone:** the Board, about 15 KB of JSON plus cutouts.

```
┌──────────────────────────┐
│ ‹ Untitled fit   Save ⋯  │
│ ┌──────────────────────┐ │
│ │  head   [cap]        │ │  slots snap; free drag too
│ │  outer  [jacket]     │ │
│ │  top    [ + ]        │ │  "+" asks the designer
│ │  bottom [pant]       │ │
│ │  shoes  [shoe]       │ │
│ └──────────────────────┘ │
│ Total $412 · 4 pieces    │
│ [Rack drawer ▴]          │  swipe up: Rack, one-handed
└──────────────────────────┘
```

**Desktop:** the Rack in a left column, the Board in the centre, the
designer on the right (the Ask Wags panel). **Fits** is a gallery of
exported board images, with versions in the row menu.

**Phone:** the Extractor, about 30 KB with results.

```
┌──────────────────────────┐
│ ‹ Inspo                  │
│ ┌──────────────────────┐ │
│ │ screenshot           │ │
│ │  (jacket) (lamp)     │ │  chips on boxes
│ │      (sneaker)       │ │
│ └──────────────────────┘ │
│ Jacket · black nylon     │
│ EXACT ▸ 3 matches        │
│ SIMILAR ▸ 10, $90–$240   │
│  ✓ in size · ? unknown   │
│ [Save to Rack] [Spaces]  │
└──────────────────────────┘
```

**Desktop:** the image on the left, the two lanes in columns on the right.

---

## 8. Risks and mitigations

| Risk | Mitigation, planned now |
|---|---|
| Bot blocks (measured: 6 of 9 placeholders) | The in-Safari capture is the primary path; the server ladder is the fallback; blocked is a visible state |
| A retailer changes its page | The ladder prefers structured data (Shopify `.js`, JSON-LD) over the DOM; each snapshot records its step, so a drop in step-0/1 hits per domain shows up; a weekly per-retailer step count |
| SerpApi quota exhausted | The Account API read before each call, refusal at ≤ 25, push at 200, a 30-day cache, never per detected item |
| Lens or Shopping shapes change (Lens lost Products, Oct 2026) | Schema validation on each response; a failed parse refuses loudly (the ESPN pattern) |
| Copyright of cached images | A private bucket, signed URLs, owner-only; never published or shared; deleted with the piece |
| AGPL in the bundle | Model removal only as a fallback; the owner decides (§3 H5) |
| Inbox token leak | Hashed at rest, revocable, rate-limited, 5 MB cap, writes only an inbox row (no read access) |
| Storage tier | ~280 KB a piece measured before build; warning at 600 MB; deletes cascade |
| Size mismatch shown as a match | Unknown is never "in your size"; tall must match exactly; the normalizer table is a test |

---

## Sources

- WebKit bug 194593: https://bugs.webkit.org/show_bug.cgi?id=194593
- MDN `share_target`: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/share_target
- Apple, Run JavaScript on Webpage: https://support.apple.com/guide/shortcuts/run-javascript-on-a-web-page-apd218e2187d/ios
- SerpApi pricing, Lens, exact matches, Shopping, Account API: https://serpapi.com/pricing, https://serpapi.com/google-lens-api, https://serpapi.com/google-lens-exact-matches-api, https://serpapi.com/google-shopping-api, https://serpapi.com/account-api
- SearchAPI pricing and Lens docs: https://www.searchapi.io/pricing, https://www.searchapi.io/docs/google-lens
- Bright Data Lens: https://brightdata.com/products/serp-api/google-search/lens
- Bing Search API retirement: https://learn.microsoft.com/en-us/lifecycle/announcements/bing-search-api-retirement
- Claude vision and coordinates: https://platform.claude.com/docs/en/build-with-claude/vision, https://platform.claude.com/docs/en/build-with-claude/vision-coordinates
- `@imgly/background-removal`: https://npmjs.com/package/@imgly/background-removal
- The retailer probe: run from the owner's machine, 2026-11-30; raw responses in the session scratchpad, not committed
