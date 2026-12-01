import { expect, test } from "@playwright/test";

import { hasOwner, setTheme, signIn } from "./support/owner";

// Screenshot review for the Fit Lab Step 0 mockups (docs/fitlab_plan.md §7):
// /design/fitlab renders both themes itself, so one app theme is enough.
// One full-page shot per mockup section, phone (390) and desktop (1440).
// Static test data; nothing is written. Written to
// e2e/screenshots/fitlab-mockups/ (gitignored).
//   pnpm test:e2e e2e/screens-fitlab.spec.ts --workers=1 --output=test-results/screens-fitlab

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

const DIR = "e2e/screenshots/fitlab-mockups";

test("fit lab mockups", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const phone = testInfo.project.name === "phone";
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  const w = phone ? "390" : "1440";

  await signIn(page, "/design/fitlab");
  await setTheme(page, "night");
  await page.goto("/design/fitlab");
  await page.waitForLoadState("networkidle");

  for (const id of ["a", "b", "extractor"] as const) {
    const section = page.getByTestId(`fitlab-${id}`);
    await expect(section).toBeVisible();
    await section.screenshot({ path: `${DIR}/fitlab-${id}-${w}.png` });
  }
});
