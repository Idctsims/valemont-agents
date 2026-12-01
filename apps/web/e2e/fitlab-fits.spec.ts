import { expect, test } from "@playwright/test";

import { hasOwner, signIn, useE2eMarker } from "./support/owner";

// Fit Lab 6.3 (db/099; docs/fitlab_phase63_64.md), against the local build and
// the real database, TEST rows only (the e2e marker). It needs at least one
// test piece on the Rack: run e2e/fitlab-rack.spec.ts first.
//   pnpm test:e2e e2e/fitlab-fits.spec.ts --project=phone --output=test-results/fitlab-fits

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

test("a fit is laid out, saved, edited into version 2, and both versions stay", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/fits/new");
  await page.goto("/lookbook/fits/new");
  const shelf = page.getByTestId("fit-shelf-piece");
  test.skip((await shelf.count()) === 0, "no test piece on the Rack: run fitlab-rack.spec.ts first");

  await shelf.first().click();
  await expect(page.getByTestId("fit-piece")).toHaveCount(1);
  await expect(page.getByTestId("fit-tools")).toBeVisible();
  await page.getByRole("button", { name: "Bigger" }).click();
  await page.getByRole("button", { name: "Turn right" }).click();
  await page.getByTestId("fit-name").fill(`e2e fit ${Date.now()}`);
  await page.getByTestId("fit-occasion").fill("e2e, weekend");
  await page.getByTestId("fit-save").click();

  await page.waitForURL(/\/lookbook\/fits\/\d+$/, { timeout: 30_000 });
  await expect(page.getByTestId("fit-table")).toBeVisible();
  await expect(page.getByTestId("fit-pieces").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("fit-versions").locator("li")).toHaveCount(1);

  await page.getByTestId("fit-edit").click();
  await page.waitForURL(/\/edit$/);
  await expect(page.getByTestId("fit-piece")).toHaveCount(1);
  await page.getByTestId("fit-piece").first().click();
  await page.getByRole("button", { name: "Smaller" }).click();
  await page.getByTestId("fit-save").click();
  await page.waitForURL(/\/lookbook\/fits\/\d+$/, { timeout: 30_000 });
  await expect(page.getByTestId("fit-versions").locator("li")).toHaveCount(2);

  await page.getByTestId("fit-versions").getByText("Version 1").click();
  await expect(page).toHaveURL(/\?v=1$/);
  await expect(page.getByText("See the latest")).toBeVisible();
});

test("the gallery lists fits and filters by occasion", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/fits");
  await page.goto("/lookbook/fits?tag=e2e");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fits");
  const cards = page.getByTestId("fit-card");
  test.skip((await cards.count()) === 0, "no test fit yet: the first test makes one");
  await expect(cards.first()).toBeVisible();
});
