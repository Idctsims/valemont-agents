# Fit Lab: Spaces & Gear (non-clothing from Inspo)

**Status: approved and being built (owner, 2026-12-01: "approved, build it").**
Branch `fitlab-things`; migration `db/101`. A slice of 6.6's categories,
built ahead of the rest of 6.6 (which stays on hold).

## Why

The Inspo Extractor finds every item in a screenshot (6.1) and searches the
shops for any of them (6.4), but only clothing could be kept: Save to Rack
takes worn things, because every Rack piece carries a clothing slot
(§0.14a). A lamp, a couch or a speaker found in a screenshot had nowhere to
go. The owner's categories (`fitlab_plan.md` §0.3, Nov 30) put them in
**Spaces** and **Gear**.

## What it does

- **A Lookbook section, Spaces & Gear** (`/lookbook/things`), two shelves:
  - **Spaces:** furniture, lighting, decor;
  - **Gear:** electronics, vehicles, other objects.
  The shelf is set from the detected kind; the owner can move a thing.
- **From a screenshot:** a non-clothing item on an Inspo image gets
  "Save to Spaces" or "Save to Gear". Its picture is the screenshot's crop;
  the name and colour come from detection.
- **From Find:** Save on a shop result reads the product page (the Rack's
  reader: title, brand, price, up to 4 photos copied to the private bucket)
  and saves it to the shelf for that item.
- **A thing:** picture, name, brand, colour, price, shop link, want or own,
  notes. Archived, never deleted. Every price read is kept (append-only), for
  6.6's Watch later.
- **Not here:** sizes, the fit board, Style DNA (about how the owner dresses).

## Decisions (mine, approved with the design)

- **A separate collection, not the Rack:** `things`, `thing_images`,
  `thing_snapshots`, `thing_save()` mirror db/098's pieces, minus slot and
  sizes. Widening the Rack would bend §0.14a, the size logic and the board.
- **Storage:** a link thing's photos are copied under `pieces/` (the existing
  "fitlab owner pieces" policy), so no dashboard step is needed.
- **A screenshot thing's item must be non-clothing**, and its kind is the
  item's; the database checks both.
- **Cost:** nothing new per save except the existing ~$0.001 Haiku read when a
  shop page can't be read directly. No SerpApi search without a tap.

## Done when (the owner ticks)

- [ ] A lamp (or any non-clothing item) on an Inspo image saves to Spaces or
      Gear with its crop as its picture
- [ ] Save on a Find result for a non-clothing item lands in the right shelf
      with its price and photos
- [ ] Spaces & Gear lists both shelves; a thing can move shelf, be marked
      owned, and be archived
- [ ] The migration applied and verified, recorded the same session; the live
      suite green
