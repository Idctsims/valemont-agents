# Share several parlays at once (design)

Owner-approved 2026-12-07. Size: a small change, the Parlays page only
(`apps/web`); no worker, no migration.

## Intent

The owner sends parlay tickets to a friend. Today that means one screenshot per
card. The friend must never need to sign in to anything of ours.

## Goals

- Select several tickets on `/betting/parlays` (any tiers) and share them in one go.
- What is sent: **one picture** of the selected cards that looks like the app,
  plus **one text message** with each ticket's Kalshi combo link.
- Works through iMessage (the iPhone share sheet).
- The picture alone is enough to place the same legs on another sportsbook.

## Non-goals / anti-goals

- No public page and no link into this app (it is owner-only; a public betting
  page is ruled out).
- No money or record data in what is shared: no stake, paper/live wording,
  "placed" mark, P&L.
- No change to the worker's signer request: shares reuse "Get Kalshi link" as is.

## Approaches considered

- **A. Text message with Kalshi links** (picked, with B's picture added).
- **B. A picture of the cards** (added to A at the owner's request, for other platforms).
- **C. A public share page with its own preview image**: rejected, the first
  anon-readable betting page, against the app's lock-down.

Kalshi's own sharing is a link that unfurls into a preview image. Our Kalshi
links unfurl the same way in iMessage; our own picture covers everything else.

## The design

1. **Select mode.** A "Select" control on the Parlays page puts a checkbox on
   every ticket card. A bottom bar shows "Share N". At most 20 tickets a share
   (Kalshi's 20 links per 10 minutes, db/077's guard pattern in db/104).
2. **Links.** On Share, every selected ticket without an answered Kalshi link
   gets one through the existing "Get Kalshi link" path (insert
   `kalshi_combo_links`, poll). Wait up to ~30 s. A refused, failed or
   timed-out ticket is shared without a link, its legs written out.
3. **Picture.** The real `TicketCard`s are captured from the DOM (a small
   DOM-to-PNG library, chosen and checked against current docs at plan time),
   stacked into one PNG with a header (`Valemont parlays · <day>`). Rendered in
   a frozen state: no checkboxes, buttons or placed mark.
   - Player headshots and team logos come from ESPN's CDN. The capture needs
     them readable (CORS) and the CSP's `connect-src` may need ESPN. **Spike
     this first.** If ESPN refuses, the face falls back to the existing
     placeholder and the rest is identical.
4. **Message text**, one block per ticket: tier, legs count, multiple; each
   leg in the app's own words (`legWords`); the Kalshi link if there is one.
5. **Share.** `navigator.share({ files: [png], text })`, the same pattern as
   Fit Lab's `shareOrDownload`; on desktop, download the PNG and copy the text.
   After the sheet closes the bar offers **Copy message** (clipboard), because
   some apps keep only the image.

## Constraints

- CLAUDE.md §1's combo-link exception gains one line: a multi-ticket share is
  the owner's tap and triggers the same single request per ticket.
- Tokens only (`check:tokens`), PS 5.1, merge commit.

## Left to the builder

- The DOM-to-PNG library and the capture's pixel ratio and width.
- Exact layout of the select bar.

## Verification

- Unit tests for the message text and the selection cap.
- A logged-out-safe e2e for select mode; an owner spec for the share flow.
- **Phone check (owner):** share 3 tickets to yourself in iMessage: the
  picture arrives, the text and Kalshi previews arrive, Copy message works.
