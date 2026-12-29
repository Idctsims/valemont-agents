import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { addTestTechStory, hasOwner, runPrefix, signIn, storyReactions, useE2eMarker } from "./support/owner";

// Tech Hub (Chat 4 Phase 1; docs/tech_hub.md), needs db/045.
//
// Logged out: /tech and a story link are owner-only.
// Signed in as the owner's REAL account, on TEST rows only (db/045
// add_test_tech_story: is_test, from the official test source, the e2e
// marker):
//   * an app on the shelf keeps its choice in the URL;
//   * an old category link shows only its category;
//   * pillar separation: a Love on /tech writes pillar 'tech' only;
//   * no tech story on /news (either tab), on Home or on /sports;
//   * a test story is invisible without the marker, and has no story page.
// Test stories never reach a real profile, For you, Wags or the brief; the
// rows written here stay (append-only), each named with this run's prefix.
//
// Run (owner, CLAUDE.md §6):
//   pnpm test:e2e e2e/tech.spec.ts --project=phone --output=test-results/tech

test.describe("logged out", () => {
  test("/tech asks for sign-in", async ({ page }) => {
    await page.goto("/tech?category=tooling");
    await expect(page).toHaveURL(/\/login\?next=%2Ftech/);
  });

  test("a story link asks for sign-in", async ({ page }) => {
    await page.goto("/tech/story/1");
    await expect(page).toHaveURL(/\/login\?next=%2Ftech%2Fstory%2F1/);
  });
});

test.describe("owner", () => {
  test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");
  test.describe.configure({ mode: "serial" });

  const P = runPrefix();
  let context: BrowserContext;
  let page: Page;

  test.beforeAll(async ({ browser }, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    context = await browser.newContext(testInfo.project.use);
    await useE2eMarker(context, testInfo.project.use.baseURL!);
    page = await context.newPage();
    await signIn(page, "/tech");
  });

  test.afterAll(async ({}, testInfo) => {
    if (testInfo.project.name !== "phone") return;
    await context?.close();
  });

  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "phone project");
  });

  test("an app shows its own stories, and a second tap closes it", async () => {
    await page.goto("/tech");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tech Hub");
    await expect(page.getByTestId("tech-apps").locator("[aria-current]")).toHaveCount(0);
    await page.getByTestId("tech-app-vercel").click();
    await expect(page).toHaveURL(/\/tech\?app=vercel$/);
    await expect(page.getByTestId("tech-app-vercel")).toHaveAttribute("aria-current", "page");
    await page.reload();
    await expect(page.getByTestId("tech-app-vercel")).toHaveAttribute("aria-current", "page");
    await page.getByTestId("tech-app-vercel").click();
    await expect(page).toHaveURL(/\/tech$/);
    // Something that isn't an app is the whole shelf.
    await page.goto("/tech?app=deals");
    await expect(page.getByTestId("tech-apps").locator("[aria-current]")).toHaveCount(0);
  });

  test("a category link still shows only its category", async () => {
    const stamp = Date.now();
    const credits = `${P}credits ${stamp}`;
    const tooling = `${P}tooling ${stamp}`;
    await addTestTechStory({ category: "pricing_credits", title: credits, summary: "A credits test story.", url: `https://publisher.e2e.invalid/credits-${stamp}` });
    const id = await addTestTechStory({ category: "tooling", title: tooling, summary: null, url: `https://publisher.e2e.invalid/tooling-${stamp}` });
    const cards = () => page.getByTestId("feed-latest").getByTestId("feed-card");

    await page.goto("/tech?category=pricing_credits&feed=latest");
    await expect(cards().filter({ hasText: credits })).toHaveCount(1);
    await expect(cards().filter({ hasText: tooling })).toHaveCount(0);
    await page.goto("/tech?feed=latest");
    await expect(cards().filter({ hasText: credits })).toHaveCount(1);
    await expect(cards().filter({ hasText: tooling })).toHaveCount(1);
    // No summary yet: its page is the headline and the link, never hidden.
    await page.goto(`/tech/story/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(tooling);
    await expect(page.getByTestId("feed-summary")).toHaveCount(0);
    await expect(page.getByTestId("feed-link")).toHaveAttribute("href", `https://publisher.e2e.invalid/tooling-${stamp}`);
  });

  test("a Love on Tech is a tech reaction, never Home's or Sports'; Not for me can be undone", async () => {
    const stamp = Date.now();
    const title = `${P}love on tech ${stamp}`;
    const id = await addTestTechStory({ category: "agents", title, summary: "A test story.", url: `https://publisher.e2e.invalid/love-${stamp}` });
    await page.goto("/tech?category=agents&feed=latest");
    await page.getByTestId("feed-card").filter({ hasText: title }).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/tech/story/${id}$`));
    await page.getByTestId("react-love").click();
    await expect(page.getByTestId("react-love")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("story-acts")).toHaveAttribute("aria-busy", "false");
    await expect.poll(() => storyReactions(id)).toEqual([{ pillar: "tech", reaction: "love" }]);
    await page.getByTestId("react-not-interested").click();
    await page.getByTestId("feed-undo").click();
    await expect(page.getByTestId("feed-link")).toBeVisible();
    await expect(page.getByTestId("story-acts")).toHaveAttribute("aria-busy", "false");
  });

  test("no tech story on /news, Home or /sports", async () => {
    const stamp = Date.now();
    const title = `${P}never on news ${stamp}`;
    await addTestTechStory({ category: "models_features", title, summary: "A test story.", url: `https://publisher.e2e.invalid/never-${stamp}` });
    // The marker shows test stories in Latest, so Latest is the real check:
    // even a visible test tech story never reaches these pages.
    await page.goto("/tech?feed=latest");
    await expect(page.getByText(title)).toHaveCount(1);
    for (const url of ["/news?feed=latest", "/news", "/", "/sports?feed=latest", "/sports"]) {
      await page.goto(url);
      await expect(page.getByTestId("feed-card").first().or(page.getByTestId("feed-empty"))).toBeVisible();
      await expect(page.getByText(title), url).toHaveCount(0);
    }
  });

  test("a test story is invisible without the marker, and has no story page", async ({}, testInfo) => {
    const baseURL = testInfo.project.use.baseURL!;
    const stamp = Date.now();
    const title = `${P}hidden ${stamp}`;
    const id = await addTestTechStory({ category: "stack", title, summary: "A test story.", url: `https://publisher.e2e.invalid/hidden-${stamp}` });
    try {
      // Same signed-in context, marker off (a second sign-in trips Supabase Auth's limit).
      await context.unroute(`${baseURL}/**`);
      await page.goto("/tech?feed=latest");
      await expect(page.getByTestId("feed-card").first().or(page.getByTestId("feed-empty"))).toBeVisible();
      await expect(page.getByText(title)).toHaveCount(0);
      await page.goto("/tech?category=stack");
      await expect(page.getByText(title)).toHaveCount(0);
    } finally {
      await useE2eMarker(context, baseURL);
    }
    // The push's deep link reads real stories only: a test story is a 404.
    await context.unroute(`${baseURL}/**`);
    const res = await page.goto(`/tech/story/${id}`);
    expect(res?.status()).toBe(404);
    await useE2eMarker(context, baseURL);
  });
});
