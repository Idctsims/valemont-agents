import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { addTestStory, hasOwner, runPrefix, signIn, useE2eMarker } from "./support/owner";

// The feed, signed in as the owner's REAL account. Two TEST stories are
// seeded through the e2e marker path (db/032 add_test_story): is_test, so the
// real feed never shows them, and a marked request does. Their links are
// .invalid publisher URLs, never news.google.com. Stories are kept like
// briefs: the test rows stay, invisible.

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");
test.describe.configure({ mode: "serial" });

const P = runPrefix();
const WITH_SUMMARY = `${P}Ross and Soffer scrap the airport hotel`;
const HEADLINE_ONLY = `${P}Texans trade for Harrison`;
const SUMMARY = "The FAA grounded the plan, so the developers walked away from the site.";
const URL_A = `https://publisher.e2e.invalid/${Date.now()}-a`;
const URL_B = `https://publisher.e2e.invalid/${Date.now()}-b`;
// Test stories reach Latest only (For you never shows one: db/039).
const LATEST = "/news?feed=latest"; // Home's tabs moved to /news (Chat 3 Phase 3)

let context: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  await addTestStory({ pillar: "home", title: HEADLINE_ONLY, summary: null, url: URL_B });
  await addTestStory({ pillar: "home", title: WITH_SUMMARY, summary: SUMMARY, url: URL_A });
  context = await browser.newContext(testInfo.project.use);
  await useE2eMarker(context, testInfo.project.use.baseURL!);
  // A .invalid host cannot resolve: the new tab would land on
  // chrome-error://chromewebdata/ and lose its URL. Serve a stub instead, so
  // the tab keeps the publisher URL and nothing leaves the machine.
  await context.route("https://publisher.e2e.invalid/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>publisher</title>" }),
  );
  page = await context.newPage();
  await signIn(page, LATEST);
});

const reader = () => page.getByTestId("reader");

/** Open a story's photo; the reader fills the screen. */
async function openStory(title: string) {
  await page.getByTestId("feed-card").filter({ hasText: title }).getByTestId("photo-open").click();
  await expect(reader().getByTestId("reader-title")).toHaveText(title);
}

test.afterAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  await context?.close();
});

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone project");
});

test("Latest shows the photo wall; a photo opens the reader, whose link is the publisher's", async () => {
  await page.goto(LATEST);
  await expect(page.getByTestId("feed-tab-latest")).toHaveAttribute("aria-current", "page");
  const card = page.getByTestId("feed-latest").getByTestId("feed-card").filter({ hasText: WITH_SUMMARY });
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId("feed-test")).toHaveText("test");
  await openStory(WITH_SUMMARY);
  await expect(reader().getByTestId("reader-meta")).toHaveText(/^Test source, (just now|\d+ min ago)$/);
  await expect(reader().getByTestId("feed-summary")).toHaveText(SUMMARY);
  const link = reader().getByTestId("feed-link");
  await expect(link).toHaveAttribute("href", URL_A);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  const [popup] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await popup.waitForLoadState("domcontentloaded");
  expect(popup.url()).toBe(URL_A);
  await popup.close();
});

test("the reader steps through the stories and closes", async () => {
  await page.goto(LATEST);
  await openStory(WITH_SUMMARY);
  await reader().getByTestId("reader-next").click();
  await expect(reader().getByTestId("reader-title")).not.toHaveText(WITH_SUMMARY);
  await reader().getByRole("button", { name: "Previous story" }).click();
  await expect(reader().getByTestId("reader-title")).toHaveText(WITH_SUMMARY);
  await reader().getByRole("button", { name: "Close" }).click();
  await expect(reader()).toHaveCount(0);
});

test("a story with no summary shows its headline alone", async () => {
  await page.goto(LATEST);
  await openStory(HEADLINE_ONLY);
  await expect(reader().getByTestId("feed-summary")).toHaveCount(0);
  await expect(reader().getByTestId("feed-outlets")).toHaveCount(0);
});

test("no card links to news.google.com", async () => {
  await page.goto(LATEST);
  await page.getByTestId("photo-open").first().click();
  const n = Math.min(10, await page.getByTestId("feed-card").count());
  for (let i = 0; i < n; i++) {
    expect(await reader().getByTestId("feed-link").getAttribute("href")).not.toContain("news.google.com");
    await reader().getByTestId("reader-next").click();
  }
});

test("/settings/sources lists the sources and the filtered fold", async () => {
  await page.goto("/settings/sources");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sources");
  await expect(page.getByTestId("sources-summary")).toHaveText(/^\d+ of \d+ active sources OK$/);
  await expect(page.getByTestId("source-row").first()).toBeVisible();
  // The test source never appears.
  await expect(page.locator('[data-slug="_e2e"]')).toHaveCount(0);
  const fold = page.getByTestId("sources-filtered");
  await fold.getByRole("button", { name: /^Filtered today · \d+$/ }).click();
  await expect(fold.getByRole("button")).toHaveAttribute("aria-expanded", "true");
});

test("the real feed never shows a test story", async ({ browser }, testInfo) => {
  const plain = await browser.newContext(testInfo.project.use);
  const p = await plain.newPage();
  await signIn(p, LATEST);
  for (const path of [LATEST, "/"]) {
    await p.goto(path);
    if (path !== "/") await expect(p.getByTestId("feed-latest")).toBeVisible();
    await expect(p.getByTestId("feed-test")).toHaveCount(0);
  }
  await expect(p.getByText(WITH_SUMMARY)).toHaveCount(0);
  await expect(p.getByText(HEADLINE_ONLY)).toHaveCount(0);
  await plain.close();
});
