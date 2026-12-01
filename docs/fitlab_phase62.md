# Fit Lab Phase 6.2: pieces and the Rack

**Status: PLAN, waiting for the owner's approval. Nothing is built.**
Written 2026-12-01. Parent plan: `docs/fitlab_plan.md` (§0 holds the
owner's decisions; §0.21: screenshots are the main way in). Phase 6.1 and
6.1b are live (`docs/fitlab_phase61.md`).

---

## 1. What 6.2 delivers

**A piece** is one thing you own or want (clothing first, but any kind),
with:
- its images;
- its retailer, brand, title, price and colourway;
- its slot (§0.14a: always one of the six for anything worn);
- the sizes it comes in, and which are in stock when that's readable;
- want or owned, and your notes.

**Four ways a piece is made, easiest first:**

| You do | What happens | Works on |
|---|---|---|
| **Add a screenshot of a product page** (the way you already work) | The vision call that boxes items also reads the page: title, brand, price, colour, any sizes shown. The Inspo result offers **Save to Rack**, prefilled. The image is your screenshot, cropped to the product photo's box. | Every site, blocked or not |
| **Tap Save to Rack on any Inspo item** | A piece from that item: its category, slot, colour and box. You add a link, price or note if you have one. | Any screenshot |
| **Paste a product link** | The server reads the page: images, price, per-size stock. A blocked site gives a piece marked "blocked", with the suggestion to add a screenshot instead. | SKIMS, DXL, Ralph Lauren fully (tested Nov 30); others blocked |
| **Paste a Pinterest link** | The pin's image (736 px) is treated as a screenshot: added to Inspo and read for items. | Public pins (tested Dec 1 from this machine) |

**The Rack** (`/lookbook/rack`):
- every piece in a grid;
- filters: slot, category, colour, retailer, price, want or owned, and
  **in my size**;
- a piece page with its images, the sizes marked against your profile, the
  link, and edit (status, slot, notes).

**"In my size":** the size normalizer (6.1) plus your profile:
- tall must match exactly;
- per-brand overrides win;
- a size it can't read shows "size unknown", never "in your size".

**Out of 6.2:** the board and Fits (6.3), finding things to buy (6.4), the
designer (6.5), Watch and Pinterest boards (6.6), closet photos (later).

---

## 2. Questions for the owner

- **Q1. Where link reading runs (the main decision).** Recommended: in the
  **web app**, in a server action under your own session.
  - It fetches the page, then saves the product images into your private
    bucket under `pieces/`, with your session.
  - No new key anywhere, and Railway keeps holding no Storage key (your Q2
    from 6.1).
  - A link takes about 2–5 s while you watch it.
  - The alternative is the worker, which needs a Storage key on Railway
    for the first time. Its only gain is background retries.
  - Either way, sites block servers the same.
- **Q2. Telling a product page from an Inspo screenshot.** Recommended:
  **the vision call decides by itself.** One call returns the items and,
  for a product page, the product's text. Nothing extra for you to tap.
  The alternative is a "these are product pages" switch on upload.
- **Q3. A Pinterest link becomes Inspo** (its items found and boxed), not a
  Rack piece directly. You then Save to Rack what you want from it.
  Recommended.
- **Q4. What the Lookbook opens to.** Recommended: **the Rack**, with Inspo
  and Size profile beside it. Today it opens Inspo.
- **Q5. Images kept per linked piece.** Recommended: **up to 4**, about
  280 KB a piece, about 280 MB per 1,000 pieces (Supabase Free Storage is
  1 GB). Screenshot pieces reuse your screenshot: nothing extra.
- **Q6. Watch (price drops and restocks)** stays in 6.6. Confirm.

---

## 3. What it needs from you

1. **One more storage policy, in the dashboard**, the same way as before:
   - name `fitlab owner pieces`, **INSERT**, `authenticated`;
   - with check: `bucket_id = 'fitlab' and public.is_owner() and name like 'pieces/%'`.

   Only if Q1 is the web app.
2. **A migration,** its number reserved on main at build time.
   - `db/098` is M5's Dec 3 drop if that lands first: the rule is the next
     free number when written.
   - It holds `retailers`, `pieces` (slot NOT NULL), `piece_snapshots`
     (append-only: price and stock over time, for Watch later),
     `piece_images`, and the read of the product fields from extractions.
   - It asserts the storage policies, exactly as db/097 does.
3. Nothing on Railway, no new account, no paid service.

---

## 4. Build, in order

1. **The product-page read in the vision call** (worker):
   - `scene_items` gains a `page` object: is it a product page, and if so,
     the title, brand, price, currency, colour, the sizes shown, and the
     box of the main product photo;
   - validated like everything else (one retry, then it raises);
   - checked against the real API first, as for #163.
2. **The migration**, on scratch first: self-test, mutations, the INSERT
   check.
3. **Link reading (web, if Q1):** Shopify `.js`, JSON-LD
   (`Product`/`ProductGroup`, `SizeSpecification`), Ralph Lauren's
   availability map, Open Graph, in that order.
   - The step reached and the HTTP status are recorded on the snapshot.
   - `robots.txt` is honoured.
   - The Claude read of page text (Haiku, about $0.001) is the last
     fallback.
4. **Pinterest:** the pin page's `og:image`, uploaded under `uploads/` as an
   Inspo item.
5. **Save to Rack** on Inspo items; the Rack page; the piece page; "in my
   size".
6. **Tests:**
   - stubbed (the ladder on saved synthetic pages, the size match, the page
     read's validation);
   - live (the migration);
   - unit (the matcher twin);
   - owner e2e and the screenshot gate.

## 5. Cost

| Action | Cost |
|---|---|
| Product-page read | about +300 output tokens on the existing call, so about $0.016 a screenshot instead of $0.013 |
| A pasted link | $0 when the page is readable; about $0.001 on the Claude fallback |
| Pinterest link | the same as a screenshot (about $0.013) |
| Storage | about 280 KB a linked piece |

Well inside the $20 budget at your volume.

## 6. Done when (the owner ticks)

- [ ] A screenshot of a product page becomes a Rack piece with title, price
      and its photo, in one tap
- [ ] A SKIMS, DXL or Ralph Lauren link becomes a piece with images, price
      and per-size stock; a blocked link says so and suggests a screenshot
- [ ] A Pinterest link lands in Inspo with its items boxed
- [ ] The Rack filters by slot, colour, price, want/owned and **in my size**;
      a size it can't read shows "size unknown"
- [ ] Every worn piece carries one of the six slots
- [ ] The migration applied and verified, recorded the same session; the
      live suite and the screenshot gate green
