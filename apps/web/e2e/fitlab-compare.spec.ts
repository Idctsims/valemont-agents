import { expect, test } from "@playwright/test";

import { addTestExtraction, addTestStoredExtraction, hasOwner, signIn, useE2eMarker } from "./support/owner";

// Compare a fit with its Inspo (db/107; docs/fitlab_compare.md), against the
// local build and the real database, TEST rows only (the e2e marker). No AI
// call: the board opens from ?inspo= (the path an image with no clothing takes).
// It needs a test piece on the Rack: run e2e/fitlab-rack.spec.ts first.
//   pnpm test:e2e e2e/fitlab-compare.spec.ts --project=phone --output=test-results/fitlab-compare

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

test("a fit made beside an inspo keeps it; the phone switches and peeks; the link changes and clears", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  test.skip(testInfo.project.name !== "phone", "phone project");
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  const inspo = await addTestStoredExtraction();
  await signIn(page, `/lookbook/fits/new?inspo=${inspo}`);
  await page.goto(`/lookbook/fits/new?inspo=${inspo}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Compare a fit");
  const shelf = page.getByTestId("fit-shelf-piece");
  test.skip((await shelf.count()) === 0, "no test piece on the Rack: run fitlab-rack.spec.ts first");

  // The phone: Mine fills the frame; Inspo switches; holding peeks over the table.
  await expect(page.getByTestId("fit-board")).toBeVisible();
  await expect(page.getByTestId("inspo-frame")).toBeHidden();
  await page.getByTestId("compare-inspo").click();
  await expect(page.getByTestId("inspo-frame")).toBeVisible();
  await expect(page.getByTestId("fit-board")).toBeHidden();
  await page.getByTestId("compare-mine").click();
  const hold = page.getByTestId("inspo-hold");
  await hold.hover();
  await page.mouse.down();
  await expect(page.getByTestId("inspo-peek")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId("inspo-peek")).toHaveCount(0);

  await shelf.first().click();
  await page.getByTestId("fit-name").fill(`e2e compare ${Date.now()}`);
  await page.getByTestId("fit-save").click();
  await page.waitForURL(/\/lookbook\/fits\/\d+$/, { timeout: 30_000 });
  await expect(page.getByTestId("inspo-compare")).toBeVisible();
  await expect(page.getByRole("link", { name: "Inspired by this look" })).toHaveAttribute("href", `/lookbook/inspo/${inspo}`);

  // The edit board keeps it beside the table.
  await page.getByTestId("fit-edit").click();
  await page.waitForURL(/\/edit$/);
  await expect(page.getByTestId("inspo-compare")).toBeVisible();
  await page.goBack();

  // Stop comparing, then pick it again from the picker.
  await page.getByTestId("inspo-clear").click();
  await expect(page.getByTestId("inspo-compare")).toHaveCount(0);
  await page.getByTestId("inspo-pick-open").click();
  const choice = page.getByTestId("inspo-choice").first();
  await expect(choice).toBeVisible({ timeout: 15_000 });
  await choice.click();
  await expect(page.getByTestId("inspo-compare")).toBeVisible();
});

test("an image without a stored file offers no compare", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone project");
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  const local = await addTestExtraction();
  await signIn(page, `/lookbook/inspo/${local}`);
  await page.goto(`/lookbook/inspo/${local}`);
  await expect(page.getByTestId("reference-actions")).toBeVisible();
  await expect(page.getByTestId("compare-fit")).toHaveCount(0);
  // And a board asked for it directly opens as a plain new fit.
  await page.goto(`/lookbook/fits/new?inspo=${local}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New fit");
  await expect(page.getByTestId("inspo-compare")).toHaveCount(0);
});
