import { expect, test } from "@playwright/test";

import { addTestExtraction, hasOwner, signIn, useE2eMarker } from "./support/owner";

// Fit Lab 6.5 (db/100; docs/fitlab_phase65.md), against the local build, the
// real database and the MOCK model (WAGS_MOCK=1: no Claude call, no ai_usage),
// TEST rows only (the e2e marker). The reference is add_test_extraction's
// outfit: a chore coat (outer), a pleated trouser (bottom) and a floor lamp.
// Test Rack pieces come from e2e/fitlab-rack.spec.ts; with none, every row
// says "Nothing in your Rack for this".
//   pnpm test:e2e e2e/fitlab-style.spec.ts --project=phone --output=test-results/fitlab-style

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

test("build a fit from a reference: worn items only, Rack first, rows editable, onto the table", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const extractionId = await addTestExtraction();
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, `/lookbook/inspo/${extractionId}`);
  await page.goto(`/lookbook/inspo/${extractionId}`);
  await page.getByTestId("build-from-this").click();
  await page.waitForURL(/\/lookbook\/build\/\d+$/, { timeout: 30_000 });

  // The lamp is not clothing: two rows, outer before bottom.
  const rows = page.getByTestId("build-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByRole("heading")).toHaveText("chore coat");
  await expect(rows.nth(1).getByRole("heading")).toHaveText("pleated trouser");

  for (const i of [0, 1]) {
    const row = rows.nth(i);
    if ((await row.getAttribute("data-piece")) === "") {
      await expect(row.getByText("Nothing in your Rack for this")).toBeVisible();
    } else {
      // Leave it out, then put it back: each edit is saved and survives a reload.
      await row.getByTestId("build-exclude").click();
      await expect(row).toHaveAttribute("data-excluded", "true");
      await page.reload();
      await expect(rows.nth(i)).toHaveAttribute("data-excluded", "true");
      await rows.nth(i).getByTestId("build-include").click();
      await expect(rows.nth(i)).toHaveAttribute("data-excluded", "false");
    }
  }

  // Find runs only on a tap: opening the panel searches nothing yet.
  await rows.nth(0).getByTestId("build-find").click();
  await expect(rows.nth(0).getByTestId("find-it")).toBeVisible();
  await expect(rows.nth(0).getByTestId("find-meta")).toHaveCount(0);

  const open = page.getByTestId("build-open-table");
  if (await open.count()) {
    await open.click();
    await page.waitForURL(/\/lookbook\/fits\/new\?build=\d+$/);
    const placed = await page.getByTestId("fit-piece").count();
    expect(placed).toBeGreaterThan(0);
    await page.getByTestId("fit-name").fill(`e2e built fit ${Date.now()}`);
    await page.getByTestId("fit-save").click();
    await page.waitForURL(/\/lookbook\/fits\/\d+$/, { timeout: 30_000 });
    await expect(page.getByTestId("fit-pieces").locator("li")).toHaveCount(placed);
  }

  // A second visit opens the same build; it is not matched again.
  await page.goto(`/lookbook/inspo/${extractionId}`);
  await expect(page.getByTestId("build-open")).toBeVisible();
});
