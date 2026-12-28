import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { addTestMyBets, hasOwner, signIn, useE2eMarker } from "./support/owner";

// My Bets (db/110; docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md).
// The marked session sees five E2E- test bets and no real one; the figures below
// are those bets'. It never touches Kalshi and writes only test rows.
//
// Run (owner, CLAUDE.md §6, the Read-Host form):
//   pnpm test:e2e e2e/my-bets.spec.ts --project=phone --output=test-results/my-bets

test("signed out, it asks for the login", async ({ page }) => {
  await page.goto("/betting/mybets");
  await expect(page).toHaveURL(/\/login\?next=%2Fbetting%2Fmybets$/);
});

test.describe("owner", () => {
  test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");
  test.describe.configure({ mode: "serial" });

  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    await addTestMyBets();
    context = await browser.newContext(testInfo.project.use);
    await useE2eMarker(context, testInfo.project.use.baseURL!);
    page = await context.newPage();
    await signIn(page, "/betting/mybets");
  });

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name === "phone") await context?.close();
  });

  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "phone project");
  });

  const bet = (k: string) => page.locator(`[data-testid="my-bet"][data-bet="${k}"]`);

  test("the tab, the totals and what isn't counted", async () => {
    await expect(page.getByTestId("betting-tab-mybets")).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("my-bets-pl")).toHaveText("+$16.10");
    await expect(page.getByTestId("my-bets-total")).toContainText("Staked $27.10 · Got back $43.20 · 3 finished, 1 made money");
    await expect(page.getByTestId("my-bets-checks")).toHaveText("1 bet doesn't match Kalshi's own figures. It isn't in the total.");
    for (const p of ["month", "all"]) {
      await page.getByTestId(`my-bets-period-${p}`).click();
      await expect(page.getByTestId("my-bets-total")).toHaveAttribute("data-period", p);
      await expect(page.getByTestId("my-bets-pl")).toHaveText("+$16.10");
    }
  });

  test("an open combo opens to its legs", async () => {
    await expect(bet("E2E-COMBO")).toContainText("$10.00 → $84.50");
    await bet("E2E-COMBO").locator("summary").click();
    const d = bet("E2E-COMBO").getByTestId("my-bet-details");
    await expect(d).toContainText("Every leg must hit");
    await expect(d.getByRole("listitem")).toHaveCount(3);
    await expect(d.getByRole("listitem").nth(1)).toContainText("NoTest Chiefs win");
  });

  test("a sold bet, an unknown rule and a bet to check", async () => {
    await expect(bet("E2E-SOLD").getByTestId("my-bet-pl")).toHaveText("−$3.00");
    await bet("E2E-COMBO-UNKNOWN").locator("summary").click();
    await expect(bet("E2E-COMBO-UNKNOWN")).toContainText("Legs needed to win: unknown");
    await expect(bet("E2E-UNEXPLAINED").getByTestId("my-bet-check")).toBeVisible();
    await expect(bet("E2E-UNEXPLAINED").getByTestId("my-bet-pl")).toHaveText("Not counted");
  });

  test("the page doesn't scroll sideways", async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});
