# Share Several Parlays Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On `/betting/parlays`, pick several tickets and send one picture of the real cards plus one message with each ticket's Kalshi combo link, through the iPhone share sheet.

**Architecture:** Pure helpers (`lib/betting/parlay-share.ts`) build the message and cap the selection. A client bar (`components/betting/parlay-share.tsx`) asks for missing Kalshi links through the existing `requestKalshiLink` / `pollKalshiLink` actions, renders the picked `TicketCard`s off-screen in a share mode, captures them with `modern-screenshot`, then opens `navigator.share`. No worker or database change.

**Tech Stack:** Next.js 16, React, Tailwind tokens, `modern-screenshot` (new), Playwright (unit + e2e).

**Spec:** `docs/superpowers/specs/2026-12-07-parlays-share-design.md`

## Global Constraints

- At most **20** tickets a share (`SHARE_MAX = 20`; Kalshi links are capped at 20 in 10 minutes).
- Link wait: poll every 2 s, give up after **30 s**; a ticket without an answered link is shared with its legs only.
- Nothing shared carries money or record data: no stake, "to win", PAPER chip, Placed chip, P&L, status line.
- Tokens only: no raw hex or colour function in `src/` (`pnpm lint` runs `check:tokens`). Read colours from computed styles at run time.
- **iOS needs a fresh tap for `navigator.share`** (transient activation expires during a 30 s wait). So the flow is two taps: **Share N** prepares, then **Send** opens the sheet. (Builder's call, from the platform; tell the owner.)
- PowerShell 5.1 for commands; commits with `git commit -F <file>`; merge commit.

## Review Focus

1. A picked ticket that is filtered out of view (tier/status filter changed after picking) must still be shared: share from the picked ids, not from what is shown.
2. A ticket whose combo does not fit (`t.combo !== "fits"`) must not ask Kalshi (the guard would refuse); it is shared with legs only.
3. A ticket with more than `SHOW + 1` legs must show **every** leg in the picture (no "+ N more" collapse).
4. The share sheet cancelled (`AbortError`) is not an error; the bar stays on Send / Copy message.
5. Changing day while picking clears the picks (the view is keyed by day; confirm nothing leaks).

---

### Task 1: The message and the selection (pure)

**Files:**
- Create: `apps/web/src/lib/betting/parlay-share.ts`
- Test: `apps/web/e2e/parlays-share-unit.spec.ts`

**Interfaces:**
- Produces:
  - `SHARE_MAX = 20`
  - `togglePick(picked: ReadonlySet<number>, id: number): Set<number>` (adding past `SHARE_MAX` returns the set unchanged)
  - `wantsLink(t: ParlayTicket): boolean` (`t.combo === "fits"`)
  - `shareText(day: string, tickets: ParlayTicket[], games: Record<string, ParlayGame>, links: Record<number, string | undefined>): string`

- [ ] **Step 1: Write the failing tests**

```ts
test("the message: a header, one block per ticket, legs in the app's words, the link or none", () => {
  const text = shareText("2026-12-07", [ticket({ id: 1, tier: "mid", legs: [prop({})] }), ticket({ id: 2, tier: "lotto", combo: "too_many" })],
                         { "1": NBA }, { 1: "https://kalshi.com/markets/x/x/E?marketTicker=M" });
  expect(text.split("\n")[0]).toBe("Valemont parlays · Sun Dec 7");
  expect(text).toContain("1) Mid · NBA · 1 leg · ×");
  expect(text).toContain("• Jalen Suggs: 1+ threes (Detroit at Orlando)");
  expect(text).toContain("https://kalshi.com/markets/x/x/E?marketTicker=M");
  expect(text).toContain("2) Lotto");
  expect(text).not.toMatch(/\$|PAPER|paper|stake/i);
});
test("picking stops at 20 and toggles off", () => {
  let s = new Set<number>(); for (let i = 1; i <= 21; i++) s = togglePick(s, i);
  expect(s.size).toBe(20); expect(togglePick(s, 5).has(5)).toBe(false);
});
test("only a ticket that fits as one combo asks Kalshi", () => {
  expect(wantsLink(ticket({ combo: "fits" }))).toBe(true);
  expect(wantsLink(ticket({ combo: "too_many" }))).toBe(false);
});
```

Reuse the `NBA`, `prop` fixtures shape from `e2e/parlays-unit.spec.ts`; add a local `ticket(o)` builder filling `ParlayTicket`'s required fields.

- [ ] **Step 2: Run, expect FAIL** (module missing): `pnpm test:unit e2e/parlays-share-unit.spec.ts`
- [ ] **Step 3: Implement** in `parlay-share.ts`. Leg line = `• ${title}: ${detail} (${game})` from `legWords(leg, legGame-equivalent from games)`, dropping empty parts; the ticket's `where` is `Cross-sport` or `t.sport`; multiple from `multText(t)`; a ticket with no link gets the line `Not one Kalshi combo: add the legs by hand`. Day header via `Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })` on the `YYYY-MM-DD`, commas removed.
- [ ] **Step 4: Run, expect PASS**
- [ ] **Step 5: Commit** `parlays: the share message and the pick cap (pure)`

### Task 2: The card in share mode, and pick mode

**Files:**
- Modify: `apps/web/src/components/betting/parlay-card.tsx` (`TicketCard`, ~162-240)

**Interfaces:**
- Produces: `TicketCard` gains `share?: boolean` and `pick?: { checked: boolean; onToggle: () => void }`.
  - `share`: hides PAPER, Placed, the stake/"to win" line's money and the status (keeps `N legs`), the Details button, the result's money; renders every leg (no collapse); no `selected`/live border tint.
  - `pick`: a 44 px checkbox at the card's top right (label `Pick ${TIER_NAME} ticket`, `data-testid="parlay-pick"`); tapping the card body does not toggle.

- [ ] **Step 1:** Add both props; keep default rendering byte-identical when neither is set.
- [ ] **Step 2:** `pnpm lint; pnpm exec tsc --noEmit` clean; `pnpm test:unit` still green.
- [ ] **Step 3: Commit** `parlays: TicketCard share and pick modes`

### Task 3: The capture, the share, and the CSP

**Files:**
- Create: `apps/web/src/lib/share.ts`
- Create: `apps/web/src/lib/betting/share-image.ts`
- Modify: `apps/web/src/components/fitlab/fit-image.ts:118-135` (use `shareFiles`)
- Modify: `apps/web/src/lib/csp.ts:10` (`connect` gains `https://a.espncdn.com`, with a comment: the share picture fetches headshots and logos; ESPN answers `Access-Control-Allow-Origin: *`, checked Dec 7)
- Modify: `apps/web/package.json` (`pnpm add modern-screenshot`, pinned exact)

**Interfaces:**
- Produces:
  - `shareFiles(blob: Blob, name: string, text?: string): Promise<"shared" | "cancelled" | "downloaded">` (Fit Lab's `shareOrDownload` generalised: share `{ files, text, title }` when `canShare({ files })`; `AbortError` → `"cancelled"`; else download the PNG and, with `text`, write it to the clipboard). `shareOrDownload` becomes a one-line wrapper.
  - `captureCards(node: HTMLElement): Promise<Blob>`: `domToBlob(node, { scale: 2, backgroundColor: getComputedStyle(document.body).backgroundColor, fetch: { placeholderImage: <1×1 transparent data URL> } })`. A failed face falls back to transparent; the rest stays.

- [ ] **Step 1:** Add the dependency; implement both modules; switch Fit Lab to `shareFiles`.
- [ ] **Step 2:** If a CSP unit test lists `connect-src`, update it to include ESPN (`grep -rn "connect-src" e2e`).
- [ ] **Step 3:** `pnpm lint; pnpm exec tsc --noEmit; pnpm test:unit` clean.
- [ ] **Step 4: Commit** `parlays: capture cards to a PNG and share with text`

### Task 4: The Select control and the share bar

**Files:**
- Create: `apps/web/src/components/betting/parlay-share.tsx`
- Modify: `apps/web/src/components/betting/parlays-view.tsx` (state, header control, card props, bar)

**Interfaces:**
- Consumes: Task 1's helpers; Task 2's props; Task 3's `captureCards`, `shareFiles`; `requestKalshiLink(id)`, `pollKalshiLink(linkId)` from `app/(app)/betting/parlays/actions.ts` (an existing queued or answered link is reused by the server).
- Produces: `ShareBar({ day, tickets, games, live, now, onDone }: { day: string; tickets: ParlayTicket[]; games: Record<string, ParlayGame>; live: Record<string, GameLive>; now: number; onDone: () => void })`.

Behaviour:
- `ParlaysView`: a **Select** button beside the filters (`data-testid="parlays-select"`, toggles to **Cancel**). `picked: Set<number>` state (named `picked`; `selected` already means the desktop panel). In pick mode every card gets `pick`; the bar shows when `picked.size > 0`, fixed above the dock, `Share N` (`data-testid="parlays-share"`); at 20 it says `20 is the most`.
- The bar's phases: `idle` → **Share N** → `preparing` ("Getting Kalshi links… 2 of 3", then "Making the picture…") → `ready` → **Send** (`data-testid="parlays-send"`) → after the sheet: **Copy message** (`data-testid="parlays-copy"`) and **Done**. An error shows its words with **Try again**.
- Links: for each picked ticket with `wantsLink`, `requestKalshiLink`; then poll every queued one every 2 s until answered/refused/failed or 30 s. Use the answered link's `url` (the web's `comboKalshiUrl` form, as the Kalshi button does).
- Picture: render the picked tickets (from `tickets` by id, page order) as `TicketCard share` inside an off-screen container (`position: fixed; left: -10000px; width: 24rem`, the bar's own `bg-bg`), with a header line `Valemont parlays · <day>` in `label-mono`; wait two animation frames and `document.fonts.ready`; `captureCards`.
- `Send` calls `shareFiles(blob, "parlays-<day>", text)`.

- [ ] **Step 1:** Build `ShareBar` and wire `ParlaysView`.
- [ ] **Step 2:** Add an owner e2e to `e2e/parlays.spec.ts` (its existing `?day=e2e` setup): Select → pick 2 cards → `parlays-share` reads "Share 2" → tap → `parlays-send` visible within 40 s; switch the tier filter and confirm "Share 2" holds; Cancel clears picks. Stub `navigator.share` with `page.addInitScript` to record the call and assert it received 1 PNG file and text containing "Valemont parlays ·".
- [ ] **Step 3:** `pnpm lint; pnpm exec tsc --noEmit; pnpm test:unit; pnpm build` clean; logged-out `pnpm test:e2e e2e/parlays.spec.ts` green (owner tests skip).
- [ ] **Step 4: Commit** `parlays: pick several tickets and share them`

### Task 5: Record and hand over

**Files:**
- Modify: `CLAUDE.md` §1, the combo-links exception: one line — sharing several tickets at once (owner, 2026-12-07) asks the same single request per ticket, still from the owner's tap; nothing else reads the key.
- Modify: `CLAUDE.md` §7, one line under Chat 8: the share feature, the PR, pending checks.

- [ ] **Step 1:** Edit; commit `docs: record parlays share`.
- [ ] **Step 2:** Push, open the PR (body ends with the attribution line).
- [ ] **Step 3: Owner checks (pending until reported):** the owner e2e (`pnpm test:e2e e2e/parlays.spec.ts --project=phone`, `Read-Host` form, own `--output`); on the phone, Select 3 tickets → Share 3 → Send → Messages to yourself: the picture looks like the app (photos and logos present), the text and each Kalshi preview arrive, Copy message works.
