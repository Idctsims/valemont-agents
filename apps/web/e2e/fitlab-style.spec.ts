import { expect, test } from "@playwright/test";

import { addTestExtraction, addTestStyleDna, hasOwner, signIn, useE2eMarker } from "./support/owner";

// Fit Lab 6.5 (db/100; docs/fitlab_phase65.md), against the local build, the
// real database and the MOCK model (WAGS_MOCK=1: no Claude call, no ai_usage),
// TEST rows only (the e2e marker). The reference is add_test_extraction's
// outfit: a chore coat (outer), a pleated trouser (bottom) and a floor lamp.
// Test Rack pieces come from e2e/fitlab-rack.spec.ts; with none, every row
// says "Nothing on your Rack for this".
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
  await expect(rows.nth(0).getByRole("heading")).toHaveText("Chore coat");
  await expect(rows.nth(1).getByRole("heading")).toHaveText("Pleated trouser");

  for (const i of [0, 1]) {
    const row = rows.nth(i);
    if ((await row.getAttribute("data-piece")) === "") {
      await expect(row.getByText("Nothing like it in your closet")).toBeVisible();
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

test("the colour check: needs 2 pieces, gives a verdict and notes, a fix swaps on the table, a refused budget says so", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/fits/new");
  await page.goto("/lookbook/fits/new");
  const shelf = page.getByTestId("fit-shelf-piece");
  test.skip((await shelf.count()) < 2, "needs 2 test pieces on the Rack: run fitlab-rack.spec.ts first");

  await shelf.nth(0).click();
  await page.getByTestId("colour-check").click();
  await expect(page.getByTestId("colour-error")).toHaveText("Add at least 2 pieces to check their colours.");

  await shelf.nth(1).click();
  await page.getByTestId("colour-check").click();
  await expect(page.getByTestId("colour-result")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("colour-verdict")).toHaveText(/Works|Close|Clashes/);
  await expect(page.getByTestId("colour-pieces").locator("li")).toHaveCount(2);
  const swap = page.getByTestId("colour-swap");
  if (await swap.count()) {
    const labels = async () => (await page.getByTestId("fit-piece").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).sort();
    const before = await labels();
    await swap.first().click();
    await expect(page.getByTestId("fit-piece")).toHaveCount(2);
    expect(await labels()).not.toEqual(before);
  }

  // Saved: the version's check shows again on its page without a new call.
  await page.getByTestId("fit-name").fill(`e2e colour fit ${Date.now()}`);
  await page.getByTestId("fit-save").click();
  await page.waitForURL(/\/lookbook\/fits\/\d+$/, { timeout: 30_000 });
  await page.getByTestId("colour-check").click();
  await expect(page.getByTestId("colour-result")).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.getByTestId("colour-result")).toBeVisible();
  await expect(page.getByTestId("colour-check")).toHaveText("Check again");

  // A spent budget: a readable refusal, nothing stored.
  await page.setExtraHTTPHeaders({ "x-wags-e2e-budget": "over" });
  await page.getByTestId("colour-check").click();
  await expect(page.getByTestId("colour-error")).toContainText("AI budget is spent");
});

test("Style DNA shows its summary and palette, and Ask Wags opens on Fit Lab", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await addTestStyleDna();
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/style");
  await page.goto("/lookbook/style");
  const card = page.getByTestId("style-card");
  await expect(card).toHaveAttribute("data-state", "ready");
  await expect(page.getByTestId("style-summary")).toContainText("earth tones");
  await expect(page.getByTestId("style-palette").locator("li")).toHaveCount(3);
  await page.goto("/lookbook/rack");
  await expect(page.getByTestId("style-strip")).toBeVisible();

  await page.goto("/lookbook/style");
  await page.getByTestId("fitlab-ask-wags").click();
  await expect(page.getByText("Context · Fit Lab · Style DNA")).toBeVisible();
});
