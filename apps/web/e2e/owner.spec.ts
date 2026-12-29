import { expect, test, type Page } from "@playwright/test";

// Signed-in checks, skipped unless the owner's credentials are in the shell
// session (never in a file):
//   $env:E2E_OWNER_EMAIL = '...'; $env:E2E_OWNER_PASSWORD = '...'
// Each project signs in once, so a full run makes two real sign-ins.
const email = process.env.E2E_OWNER_EMAIL;
const password = process.env.E2E_OWNER_PASSWORD;

test.skip(!email || !password, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");
test.describe.configure({ mode: "serial" });

async function signIn(page: Page, next = "/goals") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email!);
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${next}$`));
}

async function setTheme(page: Page, theme: "night" | "day") {
  // Same fix as support/owner.ts: clear, then set at path "/". A `url:`
  // cookie added on a nested page gets that page's path and loses to "/".
  await page.context().clearCookies({ name: "vm-theme" });
  await page.context().addCookies([
    { name: "vm-theme", value: theme, domain: new URL(page.url()).hostname, path: "/" },
  ]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

test("onboarding renders for the owner on this device", async ({ page }, testInfo) => {
  await signIn(page, "/onboarding");
  await expect(page.getByRole("heading", { level: 1, name: "Set up your phone" })).toBeVisible();
  if (testInfo.project.name === "phone") {
    // Pixel 7 profile: Android, push supported, not installed.
    await expect(page.getByRole("heading", { name: "Install the app" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(page.getByText("Step 3 of 3")).toBeVisible();
  } else {
    await expect(page.getByRole("heading", { name: "Set this up on your phone" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enable notifications" })).toHaveCount(0);
  }
  await page.screenshot({
    path: `e2e-screenshots/onboarding-${testInfo.project.name}.png`,
    fullPage: true,
  });
});

test("onboarding on an iPhone in Safari shows Add to Home Screen", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "one iPhone run");
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  try {
    await signIn(page, "/onboarding");
    await expect(page.getByRole("heading", { name: "Add to Home Screen" })).toBeVisible();
    await expect(page.getByText("Needs iOS 16.4 or later.")).toBeVisible();
    // Locked until installed: no permission button in a Safari tab.
    await expect(page.getByRole("button", { name: "Enable notifications" })).toHaveCount(0);
    await page.screenshot({ path: "e2e-screenshots/onboarding-iphone-safari.png", fullPage: true });
  } finally {
    await context.close();
  }
});

test("owner signs in, sees the active page, and logs out", async ({ page }, testInfo) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Goals" })).toBeVisible();

  const phone = testInfo.project.name === "phone";
  if (phone) {
    const tab = page.getByRole("navigation", { name: "Dock" }).getByRole("link", {
      name: "Goals",
    });
    await expect(tab).toHaveAttribute("aria-current", "page");
  } else {
    const item = page.getByRole("navigation", { name: "Pages" }).getByRole("link", {
      name: "Goals",
    });
    await expect(item).toHaveAttribute("aria-current", "page");
  }

  for (const theme of ["night", "day"] as const) {
    await setTheme(page, theme);
    await page.screenshot({
      path: `e2e-screenshots/goals-${testInfo.project.name}-${theme}.png`,
    });
  }

  // Log out: phone under More, Settings; desktop from the rail.
  if (phone) {
    await page.getByRole("navigation", { name: "Dock" }).getByRole("button", { name: "More" }).click();
    await page.getByTestId("more-sheet").getByRole("button", { name: /^Settings/ }).click();
  }
  await page.getByRole("button", { name: "Log out" }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  // The session is really gone, not just the page.
  await page.goto("/goals");
  await expect(page).toHaveURL(/\/login\?next=%2Fgoals$/);
});

test("the More sheet fits the screen and scrolls inside itself", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the More sheet is phone only");
  // Shorter than the trays with Settings open, so the page must scroll (owner, Nov 20:
  // the page behind showed a scrollbar and the sheet never moved).
  await page.setViewportSize({ width: 390, height: 640 });
  await signIn(page, "/goals");
  await page.getByRole("navigation", { name: "Dock" }).getByRole("button", { name: "More" }).click();
  const sheet = page.getByTestId("more-sheet");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: /^Settings/ }).click();

  const box = await sheet.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  const { scrollable, bodyLocked } = await sheet.evaluate((el) => ({
    scrollable: el.scrollHeight > el.clientHeight,
    bodyLocked: getComputedStyle(document.body).overflow === "hidden",
  }));
  expect(scrollable).toBe(true);
  expect(bodyLocked).toBe(true);

  // The last link (Settings, Design tokens) is reachable by scrolling the sheet.
  const last = sheet.getByRole("link", { name: "Design tokens" });
  await sheet.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(last).toBeInViewport();

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});
