import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { hasOwner, signIn, useE2eMarker } from "./support/owner";

// Opening a parlay ticket on Kalshi (db/104; docs/superpowers/specs/2026-12-03-
// kalshi-combo-link-design.md): the leg checklist, "Get Kalshi link" (the
// worker refuses a test ticket without calling Kalshi) and the owner's
// "placed on Kalshi" mark with its undo. On the e2e fixtures (parlays.spec.ts's
// header: scripts.seed_e2e_parlays), with the marker, at ?day=e2e. Needs db/104
// pasted and the worker deployed. Every row it writes is a test row
// (is_test from the _e2e_parlays agent); the marks end undone.
//
// Run (owner, CLAUDE.md §6, the Read-Host form):
//   pnpm test:e2e e2e/parlays-kalshi.spec.ts --project=phone --output=test-results/parlays-kalshi

test.describe("owner", () => {
  test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");
  test.describe.configure({ mode: "serial" });

  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    context = await browser.newContext(testInfo.project.use);
    await useE2eMarker(context, testInfo.project.use.baseURL!);
    page = await context.newPage();
    await signIn(page, "/betting/parlays?day=e2e");
  });

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    await context?.close();
  });

  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "phone project");
  });

  // The open cross-sport Lotto fixture (its legs name "Test ").
  const ticket = () =>
    page.locator('[data-testid="parlay-ticket"][data-tier="lotto"]').filter({ hasText: "Test " }).first();
  // The fixtures were seeded once, so this one's first kickoff has likely passed: the mark says so.
  const PLACED = /^Placed on Kalshi, \$5\.00 to pay \$40\.00(, marked after start)?$/;
  const sheet = () => page.getByTestId("parlay-sheet").getByTestId("parlay-details");

  const open = async () => {
    await page.goto("/betting/parlays?day=e2e");
    await page.waitForLoadState("networkidle"); // the live poll on open first: server actions queue
    await ticket().getByTestId("parlay-details-open").click();
    await expect(sheet()).toBeVisible();
  };

  test("the checklist lists every leg with its kalshi.com page", async () => {
    await open();
    const d = sheet();
    // A leftover mark from an interrupted run: undo it first.
    if (await d.getByTestId("kalshi-not-placed").isVisible()) await d.getByTestId("kalshi-not-placed").click();
    const legs = d.getByTestId("kalshi-checklist").getByTestId("kalshi-leg");
    await d.getByTestId("kalshi-checklist").locator("summary").click();
    await expect(legs.first()).toBeVisible();
    const n = await legs.count();
    expect(n).toBeGreaterThan(1);
    for (let i = 0; i < n; i++) {
      await expect(legs.nth(i)).toContainText(/^(Yes|No)/);
      await expect(legs.nth(i).getByRole("link")).toHaveAttribute("href", /^https:\/\/kalshi\.com\/markets\/[a-z0-9_-]+\/[a-z0-9_-]+\/[a-z0-9_-]+$/);
      await expect(legs.nth(i).getByRole("link")).toHaveAttribute("target", "_blank");
    }
  });

  test("Get Kalshi link on a test ticket ends in the worker's refusal; Kalshi is never called", async () => {
    const d = sheet();
    const get = d.getByTestId("kalshi-get");
    // A rerun finds the earlier refusal already there (a refused link is not asked again).
    if (await get.isVisible()) await get.click();
    await expect(d.getByTestId("kalshi-reason")).toHaveText("test ticket: Kalshi is not called", { timeout: 45_000 });
    await expect(d.getByTestId("kalshi-open")).toHaveCount(0);
  });

  test("a payout under the stake is refused in words", async () => {
    const d = sheet();
    await d.getByTestId("kalshi-placed-open").click();
    await d.getByTestId("kalshi-stake").fill("5");
    await d.getByTestId("kalshi-payout").fill("4");
    await d.getByTestId("kalshi-place-save").click();
    await expect(d.getByTestId("kalshi-place-error")).toHaveText("Payout if it hits has to be more than the stake.");
    await expect(d.getByTestId("kalshi-placed")).toHaveCount(0);
  });

  test("placed with $5 and $40 folds the checklist away and tags the card; Not placed brings it back", async () => {
    const d = sheet();
    await d.getByTestId("kalshi-payout").fill("40");
    await d.getByTestId("kalshi-place-save").click();
    await expect(d.getByTestId("kalshi-placed")).toHaveText(PLACED);
    await expect(d.getByTestId("kalshi-checklist")).toHaveCount(0);
    await expect(d.getByTestId("kalshi-get")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(ticket().getByTestId("parlay-placed")).toHaveText(", placed on Kalshi");

    // A reload reads the mark back from the database.
    await open();
    await expect(sheet().getByTestId("kalshi-placed")).toHaveText(PLACED);
    await sheet().getByTestId("kalshi-not-placed").click();
    await expect(sheet().getByTestId("kalshi-checklist")).toBeVisible();
    await expect(sheet().getByTestId("kalshi-placed")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(ticket().getByTestId("parlay-placed")).toHaveCount(0);
  });
});
