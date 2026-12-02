import { expect, test } from "@playwright/test";

import {
  addTestExtraction,
  addTestInboxToken,
  boxEdits,
  extractionItemIds,
  hasOwner,
  appUploadStatuses,
  inboxItemStatus,
  revokeInboxToken,
  signIn,
  useE2eMarker,
} from "./support/owner";

// Fit Lab Phase 6.1 (db/096; docs/fitlab_phase61.md §4), against the local
// build and the real database, TEST rows only (a test token, so every item,
// event and extraction is is_test; the profile through add_test_size_profile).
//
//   1. A test token posts a link (waiting for ingest) and a real JPEG; the
//      production worker's vision_detect job detects the image (a real Sonnet
//      call, ~$0.01); revoked, the same token is refused (401).
//      ONLY once the Railway worker carries vision_detect, i.e. after the
//      branch is merged and deployed: before that the worker fails the job at
//      once ("no handler for kind 'vision_detect'", Dec 1) and this test waits
//      out its 3 minutes.
//   2. The Inspo page shows a test extraction's items; a box nudge is stored.
//   3. The size profile saves a test version.
//   4. (6.1b, db/097) Add screenshots on the Inspo page: a real JPEG through the
//      camera-roll input, resized and uploaded by the browser under
//      uploads/test/, recorded, and detected by the worker (~$0.013). Needs the
//      dashboard policy "fitlab owner upload" and db/097.
//
// Needs SUPABASE_INBOX_KEY in apps/web/.env.local (the route's own key), the
// e2e marker, and the owner's credentials (Read-Host form, CLAUDE.md §6):
//   pnpm test:e2e e2e/fitlab-inbox.spec.ts --project=phone --output=test-results/fitlab-inbox

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");

test("the Shortcut inbox: a link waits, an image is detected, a revoked token is refused", async ({ request, browser }) => {
  test.setTimeout(240_000);
  const { id: tokenId, token } = await addTestInboxToken(`e2e ${Date.now().toString(36)}`);
  const auth = { Authorization: `Bearer ${token}` };

  const link = await request.post("/api/inbox", { headers: auth, data: { kind: "url", url: "https://www.dxl.com/p/nautica-buckle-clogs-f3302" } });
  expect(link.status()).toBe(202);
  expect((await link.json()).status).toBe("waiting_ingest");

  // A real, decodable JPEG: a rendered outfit-like scene, captured by the browser.
  const page = await browser.newPage({ viewport: { width: 362, height: 784 } });
  await page.setContent(`<body style="margin:0;background:#d9d4c7;display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px">
    <div style="width:90px;height:40px;background:#1b1b1b;border-radius:45px 45px 4px 4px"></div>
    <div style="width:220px;height:260px;background:#6b5a3a;border-radius:12px"></div>
    <div style="width:160px;height:260px;background:#33302c"></div>
    <div style="width:200px;height:60px;background:#f2f0ea;border-radius:30px 30px 6px 6px"></div></body>`);
  const jpeg = await page.screenshot({ type: "jpeg", quality: 85 });
  await page.close();
  const image = await request.post("/api/inbox", { headers: { ...auth, "Content-Type": "image/jpeg" }, data: jpeg });
  expect(image.status()).toBe(202);
  const { id: itemId, status } = await image.json();
  expect(status).toBe("queued");

  // The worker polls every 10 s; the vision call takes a few seconds.
  await expect.poll(async () => (await inboxItemStatus(itemId))?.status, { timeout: 180_000, intervals: [5_000] }).toBe("detected");
  expect((await inboxItemStatus(itemId))?.extraction_id).toBeGreaterThan(0);

  await revokeInboxToken(tokenId);
  const refused = await request.post("/api/inbox", { headers: auth, data: { kind: "url", url: "https://a.example/x" } });
  expect(refused.status()).toBe(401);
  expect(await refused.json()).toEqual({ error: "unauthorized" });
});

test("Inspo: a test extraction's chips, and a box nudge kept as an edit", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const extractionId = await addTestExtraction();
  const [coat] = await extractionItemIds(extractionId);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, `/lookbook/inspo/${extractionId}`);
  await page.goto(`/lookbook/inspo/${extractionId}`);
  await expect(page.getByTestId("inspo-chip")).toHaveCount(3);
  await expect(page.getByTestId("inspo-item")).toContainText("chore coat");
  await page.getByTestId("inspo-chip").filter({ hasText: "floor lamp" }).click();
  await expect(page.getByTestId("inspo-item")).toContainText("lighting");
  await page.getByTestId("inspo-chip").filter({ hasText: "chore coat" }).click();
  await page.getByTestId("inspo-adjust").click();
  await page.getByRole("button", { name: "Left plus" }).click();
  await page.getByTestId("inspo-save-box").click();
  await expect(page.getByTestId("inspo-adjust")).toBeVisible();
  expect(await boxEdits(coat)).toEqual([[210, 200, 800, 520]]);
});

test("the size profile saves a new (test) version", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/profile");
  await page.goto("/lookbook/profile");
  await page.getByTestId("profile-ft").fill("6");
  await page.getByTestId("profile-in").fill("5");
  await page.getByTestId("profile-letter").selectOption("4XL");
  await page.getByTestId("profile-tall").selectOption("yes");
  await page.getByTestId("profile-waist").fill("46");
  await page.getByTestId("profile-inseam").fill("34");
  await page.getByTestId("profile-shoe").fill("14");
  await page.getByTestId("profile-trouser_break").selectOption("slight");
  await page.getByTestId("profile-save").click();
  await expect(page.getByTestId("profile-saved")).toContainText("Saved as version");

  // 3 ft 5 in is under the 48-inch floor: refused by the server, nothing saved.
  await page.getByTestId("profile-ft").fill("3");
  // An edit says so in the save bar until it's saved (owner, Dec 2).
  await expect(page.getByTestId("profile-unsaved")).toContainText("Unsaved changes");
  await page.getByTestId("profile-save").click();
  await expect(page.getByTestId("profile-error")).toContainText("height");
});

test("6.1b: a screenshot added on the Inspo page is uploaded, recorded and read", async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  const shot = await browser.newPage({ viewport: { width: 362, height: 784 } });
  await shot.setContent(`<body style="margin:0;background:#d9d4c7;display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px">
    <div style="width:90px;height:40px;background:#1b1b1b;border-radius:45px 45px 4px 4px"></div>
    <div style="width:220px;height:260px;background:#6b5a3a;border-radius:12px"></div>
    <div style="width:160px;height:260px;background:#33302c"></div>
    <div style="width:200px;height:60px;background:#f2f0ea;border-radius:30px 30px 6px 6px"></div></body>`);
  const jpeg = await shot.screenshot({ type: "jpeg", quality: 85 });
  await shot.close();

  await useE2eMarker(page.context(), testInfo.project.use.baseURL!);
  await signIn(page, "/lookbook/inspo");
  await page.goto("/lookbook/inspo");
  const since = new Date().toISOString();
  await page.getByTestId("upload-input").setInputFiles({ name: "outfit.jpg", mimeType: "image/jpeg", buffer: jpeg });
  await expect(page.getByTestId("upload-row")).toHaveAttribute("data-state", "queued", { timeout: 60_000 });

  // This upload's own row (a test app upload after `since`), read by the worker.
  await expect.poll(async () => (await appUploadStatuses(since)).join(","), { timeout: 180_000, intervals: [5_000] })
    .toBe("detected");
});
