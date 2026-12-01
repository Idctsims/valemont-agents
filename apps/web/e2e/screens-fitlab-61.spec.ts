import { expect, test, type Page } from "@playwright/test";

import { addTestExtraction, hasOwner, setTheme, signIn, useE2eMarker } from "./support/owner";

// Screenshot gate for Fit Lab Phase 6.1 (docs/fitlab_phase61.md §7): the
// Shortcut inbox, the size profile, Inspo's list and one result, in both
// themes. Phone 390 (top of each page), desktop 1440 (full page). The Inspo
// result is a TEST extraction (db/096 add_test_extraction, the e2e marker).
// Written to e2e/screenshots/fitlab-61/ (gitignored).
//   pnpm test:e2e e2e/screens-fitlab-61.spec.ts --workers=1 --output=test-results/screens-fitlab-61

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

const DIR = "e2e/screenshots/fitlab-61";

async function shot(page: Page, name: string, phone: boolean, theme: string) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${DIR}/${name}-${phone ? "390" : "1440"}-${theme}.png`, fullPage: !phone });
}

test("fit lab 6.1 screens", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const phone = testInfo.project.name === "phone";
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  const extractionId = await addTestExtraction();
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/settings/inbox");
  for (const theme of ["night", "day"] as const) {
    await setTheme(page, theme);
    for (const [name, path] of [
      ["inbox", "/settings/inbox"],
      ["profile", "/lookbook/profile"],
      ["inspo-list", "/lookbook/inspo"],
      ["inspo-result", `/lookbook/inspo/${extractionId}`],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await shot(page, name, phone, theme);
    }
  }
});
