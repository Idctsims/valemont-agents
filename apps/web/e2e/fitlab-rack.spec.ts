import { expect, test } from "@playwright/test";

import { hasOwner, signIn, useE2eMarker } from "./support/owner";

// Fit Lab 6.2 (db/098; docs/fitlab_phase62.md §6), against the local build and
// the real database, TEST rows only (the e2e marker: the piece and its images
// are is_test, under pieces/test/). The link read is REAL: the local server
// fetches DXL's product page (readable from a home IP, Dec 1). If DXL changes
// its page or blocks the read, the first test fails with what it saw.
//   pnpm test:e2e e2e/fitlab-rack.spec.ts --project=phone --output=test-results/fitlab-rack

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

const DXL = "https://www.dxl.com/p/nautica-buckle-clogs-f3302";

test("a DXL link is read, saved as a piece, and its page shows its sizes", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/rack");
  await page.goto("/lookbook/rack");
  await page.getByTestId("rack-add-open").click();
  await expect(page.getByTestId("rack-url")).toBeVisible();
  await page.getByTestId("rack-url").fill(DXL);
  await page.getByTestId("rack-read").click();
  const preview = page.getByTestId("rack-preview");
  await expect(preview).toBeVisible({ timeout: 30_000 });
  await expect(preview).toHaveAttribute("data-step", "jsonld");
  await expect(preview).toContainText("Buckle Clogs");
  await expect(page.getByTestId("rack-slot")).toHaveValue("shoes");

  await page.getByTestId("rack-save").click();
  // A link already saved by an earlier run is refused by db/098 ("already on your Rack").
  const saved = page.waitForURL(/\/lookbook\/rack\/\d+$/, { timeout: 60_000 }).then(() => "saved" as const);
  const dup = page.getByTestId("rack-error").filter({ hasText: "already on your Rack" }).waitFor({ timeout: 60_000 }).then(() => "duplicate" as const);
  const outcome = await Promise.race([saved, dup]);
  if (outcome === "saved") {
    await expect(page.getByTestId("piece-sizes")).toContainText("13");
    await expect(page.getByTestId("piece-link")).toHaveAttribute("href", DXL);
    await expect(page.getByTestId("fit-badge")).toBeVisible();
  }
});

test("the Rack's filters are links that keep their state", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/rack");
  await page.goto("/lookbook/rack?slot=shoes");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The rack");
  await page.getByTestId("rack-fit-filter").click();
  await expect(page).toHaveURL(/slot=shoes/);
  await expect(page).toHaveURL(/fit=in/);
});
