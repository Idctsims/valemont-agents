import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { addTestMyBets, hasOwner, signIn, useE2eMarker } from "./support/owner";

// My Bets (db/110, db/111; design-mocks/my-bets-mock.html).
// The marked session sees six E2E- test bets and no real one; the figures below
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

  test("the tab, the total and what isn't counted", async () => {
    await expect(page.getByTestId("betting-tab-mybets")).toHaveAttribute("aria-current", "page");
    for (const p of ["week", "month", "all"]) {
      await page.getByTestId(`my-bets-period-${p}`).click();
      await expect(page.getByTestId("my-bets-total")).toHaveAttribute("data-period", p);
      await expect(page.getByTestId("my-bets-pl")).toHaveText("+$16.10");
    }
    await expect(page.getByTestId("my-bets-flow")).toHaveText("You put in $27.10 on 3 bets and got $43.20 back.");
    await expect(page.getByTestId("my-bets-checks")).toHaveText("1 bet doesn't match Kalshi's own figures. It isn't in the total.");
  });

  test("a sold bet, and the history's filters", async () => {
    await expect(bet("E2E-SOLD").getByTestId("my-bet-pl")).toHaveText("−$3.00");
    await page.getByTestId("my-bets-show-won").click();
    await expect(page).toHaveURL(/show=won/);
    await expect(bet("E2E-SOLD")).toHaveCount(0);
    await expect(bet("E2E-WON").getByTestId("my-bet-pl")).toHaveText("+$21.20");
    await page.getByTestId("my-bets-show-all").click();
    await expect(bet("E2E-SOLD")).toBeVisible();
  });

  test("an open bet says its chance, its worth and what Kalshi pays", async () => {
    await expect(bet("E2E-LIVE").getByTestId("my-bet-chance")).toContainText("28%");
    await expect(bet("E2E-LIVE").getByTestId("my-bet-worth")).toHaveText("Worth $23.66Kalshi pays now $21.10");
    await bet("E2E-LIVE").getByTestId("my-bet-open").click();
    await expect(page.getByTestId("bet-title")).toHaveText("28% to win $84.50");
    await expect(page.getByTestId("bet-hold-words")).toHaveText("Selling now gives up $2.56 of what it's worth, and locks in $11.10 profit.");
    await expect(page.getByTestId("bet-worth")).toContainText("Worked out from each leg's own price");
    await page.getByTestId("bet-back").click();
    await expect(page.getByTestId("my-bets-pl")).toBeVisible();
  });

  test("an open combo opens to its own page, and back", async () => {
    // Its first leg missed, so it can't win any more: it waits for Kalshi under "Out today".
    await expect(bet("E2E-COMBO")).toHaveAttribute("data-fate", "out");
    await bet("E2E-COMBO").getByRole("link").click();
    await expect(page.getByTestId("bet-title")).toHaveText("Lost $10.00");
    await expect(page.getByTestId("bet-leg")).toHaveCount(3);
    await expect(page.locator('[data-testid="bet-leg"][data-state="miss"]')).toHaveCount(1);
    await expect(page.getByTestId("bet-facts")).toContainText("Every leg");
    await page.getByTestId("bet-back").click();
    await expect(page.getByTestId("my-bets-pl")).toBeVisible();
  });

  test("a bet to check says so on its page", async () => {
    await page.goto("/betting/mybets/E2E-UNEXPLAINED");
    await expect(page.getByTestId("bet-title")).toHaveText("Not counted");
    await expect(page.getByTestId("my-bet-check")).toBeVisible();
    await page.goto("/betting/mybets");
  });

  test("the cash-out alerts' setting is kept", async () => {
    const box = page.getByTestId("my-bets-alerts");
    const pick = async (s: string, words: string) => {
      await page.getByTestId(`my-bets-alert-${s}`).click();
      await expect(box).toHaveAttribute("aria-busy", "false");
      await page.reload();
      await expect(page.getByTestId(`my-bets-alert-${s}`)).toHaveAttribute("aria-pressed", "true");
      await expect(box).toContainText(words);
    };
    await pick("0", "You won't get any.");
    await pick("5", "5, 10 and 20 times");
    await pick("3", "3, 6 and 12 times");
  });

  test("the page doesn't scroll sideways", async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});
