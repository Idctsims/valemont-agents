import { expect, test, type Page } from "@playwright/test";

import { addTestExtraction, addTestStyleDna, hasOwner, setTheme, signIn, useE2eMarker } from "./support/owner";

// Screenshot gate for Fit Lab 6.5 and the redesign (the approved mock,
// design-mocks/fitlab-mock.html): the Rack, Inspo, the Build page, the Fits
// gallery, a board with the colour panel, and Style DNA, in both themes. Phone 390 (top
// of each page), desktop 1440 (full page). TEST rows only (the e2e marker), on
// the mock model. Written to e2e/screenshots/fitlab-65/ (gitignored).
//   pnpm test:e2e e2e/screens-fitlab-65.spec.ts --workers=1 --output=test-results/screens-fitlab-65

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

const DIR = "e2e/screenshots/fitlab-65";

async function shot(page: Page, name: string, phone: boolean, theme: string) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${DIR}/${name}-${phone ? "390" : "1440"}-${theme}.png`, fullPage: !phone });
}

test("fit lab 6.5 screens", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const phone = testInfo.project.name === "phone";
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  const extractionId = await addTestExtraction();
  await addTestStyleDna();
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, `/lookbook/inspo/${extractionId}`);
  await page.goto(`/lookbook/inspo/${extractionId}`);
  await page.getByTestId("build-from-this").click();
  await page.waitForURL(/\/lookbook\/build\/\d+$/, { timeout: 30_000 });
  const build = page.url();
  for (const theme of ["night", "day"] as const) {
    await setTheme(page, theme);
    await page.goto(build);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build this look");
    await shot(page, "build", phone, theme);
    for (const [name, path] of [["rack", "/lookbook/rack"], ["inspo", "/lookbook/inspo"], ["fits", "/lookbook/fits"], ["things", "/lookbook/things"]] as const) {
      await page.goto(path);
      await expect(page.getByTestId("lookbook-back")).toBeVisible();
      await shot(page, name, phone, theme);
    }
    await page.goto("/lookbook/style");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Style DNA");
    await shot(page, "style", phone, theme);
    await page.goto("/lookbook/fits/new");
    const shelf = page.getByTestId("fit-shelf-piece");
    if ((await shelf.count()) >= 2) {
      await shelf.nth(0).click();
      await shelf.nth(1).click();
      await page.getByTestId("colour-check").click();
      await expect(page.getByTestId("colour-result")).toBeVisible({ timeout: 30_000 });
    }
    await shot(page, "board-colour", phone, theme);
  }
});
