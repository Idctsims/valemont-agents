import { expect, test } from "@playwright/test";

import { addTestStoredExtraction, hasOwner, signIn, useE2eMarker } from "./support/owner";

// Fit Lab Spaces & Gear (db/101; docs/fitlab_things.md), against the local
// build and the real database, TEST rows only (the e2e marker). The reference
// is db/101's add_test_stored_extraction: a chore coat and a floor lamp, with a
// stored image path (nothing uploaded, so no picture shows).
//   pnpm test:e2e e2e/fitlab-things.spec.ts --project=phone --output=test-results/fitlab-things

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

test("a lamp from a screenshot saves to Spaces, then moves to Gear and is archived", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const extractionId = await addTestStoredExtraction();
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, `/lookbook/inspo/${extractionId}`);
  await page.goto(`/lookbook/inspo/${extractionId}`);
  await page.getByTestId("inspo-chip").filter({ hasText: "floor lamp" }).click();
  await expect(page.getByTestId("save-to-rack")).toHaveCount(0);
  await expect(page.getByTestId("things-shelf-spaces")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("save-to-things-button").click();
  await expect(page.getByTestId("things-saved")).toContainText("In Spaces");
  await page.getByTestId("things-saved").getByRole("link").click();
  await page.waitForURL(/\/lookbook\/things\/\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("floor lamp");

  await page.getByTestId("thing-shelf-gear").click();
  await expect(page.getByTestId("thing-shelf-gear")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/lookbook/things?shelf=gear");
  await expect(page.getByTestId("thing-card").first()).toBeVisible();

  await page.getByTestId("thing-card").first().click();
  await page.getByTestId("thing-status-archived").click();
  await expect(page.getByTestId("thing-status-archived")).toHaveAttribute("aria-pressed", "true");
});

test("clothing still goes to the Rack, not Spaces & Gear", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const extractionId = await addTestStoredExtraction();
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, `/lookbook/inspo/${extractionId}`);
  await page.goto(`/lookbook/inspo/${extractionId}`);
  await page.getByTestId("inspo-chip").filter({ hasText: "chore coat" }).click();
  await expect(page.getByTestId("save-to-rack")).toBeVisible();
  await expect(page.getByTestId("save-to-things")).toHaveCount(0);
});
