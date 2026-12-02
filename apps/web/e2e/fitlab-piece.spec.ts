import { expect, test } from "@playwright/test";

import { hasOwner, signIn, useE2eMarker } from "./support/owner";

// A piece already on the Rack (owner, Dec 1: "even if a piece is already on the
// rack, like an edit button"; db/101 piece_uploads). TEST rows only (the e2e
// marker). Needs a test piece: run e2e/fitlab-rack.spec.ts first.
//   pnpm test:e2e e2e/fitlab-piece.spec.ts --project=phone --output=test-results/fitlab-piece

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

test("Edit details changes the piece; a screenshot added to it is recorded and shown as being read", async ({ page, browser }, testInfo) => {
  test.setTimeout(120_000);
  const shot = await browser.newPage({ viewport: { width: 362, height: 784 } });
  await shot.setContent(`<body style="margin:0;background:#ffffff;padding:24px;font:16px sans-serif">
    <div style="width:300px;height:360px;background:#5b6b3a"></div><p>Chore coat · $168</p><p>3XLT 4XLT</p></body>`);
  const jpeg = await shot.screenshot({ type: "jpeg", quality: 85 });
  await shot.close();

  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/rack");
  await page.goto("/lookbook/rack");
  const pieces = page.getByTestId("rack-piece");
  test.skip((await pieces.count()) === 0, "no test piece on the Rack: run fitlab-rack.spec.ts first");
  await pieces.first().click();
  await page.waitForURL(/\/lookbook\/rack\/\d+$/);

  const colour = `olive ${Date.now() % 10000}`;
  await page.getByTestId("piece-edit-open").click();
  await page.getByTestId("piece-edit-color").fill(colour);
  await page.getByTestId("piece-edit-save").click();
  await expect(page.getByTestId("piece-edit-open")).toBeVisible();
  await page.reload();
  await expect(page.getByText(colour).first()).toBeVisible();

  await page.getByTestId("upload-input").setInputFiles({ name: "coat-page.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(page.getByTestId("upload-row")).toHaveAttribute("data-state", "queued", { timeout: 60_000 });
  await page.reload();
  await expect(page.getByTestId("piece-upload").first()).toBeVisible();
});
