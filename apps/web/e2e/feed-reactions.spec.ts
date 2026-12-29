import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";

import { addTestStory, hasOwner, runPrefix, signIn, storyReactions, useE2eMarker } from "./support/owner";

// Reactions on the feed (Chat 3 Phase 2), signed in as the owner's REAL
// account, on TEST stories only (db/032 add_test_story, the e2e marker): a
// test story never reaches a profile, For you, ctx_feed or the brief, so the
// reactions written here (feed_reactions is append-only; they stay) train
// nothing. Each test seeds its own story and touches only it.
//
//   * the buttons never open the publisher; Love marks and toggles;
//   * Not interested moves the reader on, with an Undo toast; Undo writes
//     'undo' and brings it back; a reload keeps a dismissed story gone;
//   * opening the publisher writes one 'open' row (the beacon);
//   * the tabs; /settings/feed for the owner, whose
//     pending count never includes a reaction on a test story.

test.skip(!hasOwner, "set E2E_OWNER_EMAIL and E2E_OWNER_PASSWORD to run");
test.describe.configure({ mode: "serial" });

const P = runPrefix();
const LATEST = "/news?feed=latest"; // Home's tabs moved to /news (Chat 3 Phase 3)
let context: BrowserContext;
let page: Page;
const opened: string[] = [];

test.beforeAll(async ({ browser }, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  context = await browser.newContext(testInfo.project.use);
  await useE2eMarker(context, testInfo.project.use.baseURL!);
  await context.route("https://publisher.e2e.invalid/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<title>publisher</title>" }),
  );
  context.on("page", (p) => opened.push(p.url()));
  page = await context.newPage();
  await signIn(page, LATEST);
});

test.afterAll(async ({}, testInfo) => {
  if (testInfo.project.name !== "phone") return;
  await context?.close();
});

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone project");
});

/** A fresh test story at the top of Latest (newest first). */
async function seed(name: string): Promise<{ id: number; title: string; card: Locator }> {
  const title = `${P}${name}`;
  const id = await addTestStory({ pillar: "home", title, summary: "A test summary.", url: `https://publisher.e2e.invalid/${Date.now()}-${name.replaceAll(" ", "-")}` });
  await page.goto(LATEST);
  const card = page.getByTestId("feed-latest").getByTestId("feed-card").filter({ hasText: title });
  await expect(card).toHaveCount(1);
  return { id, title, card };
}

async function settled() {
  await expect(page.getByTestId("feed-latest")).toHaveAttribute("aria-busy", "false");
}

const reader = () => page.getByTestId("reader");
const open = (card: Locator) => card.getByTestId("photo-open").click();

test("Love marks the story, a second tap takes it back, and the publisher never opens", async () => {
  const { id, card } = await seed("love button");
  opened.length = 0;
  await open(card);
  const love = reader().getByTestId("react-love");
  await love.click();
  await expect(love).toHaveAttribute("aria-pressed", "true");
  await settled();
  await page.reload();
  await expect(card).toHaveAttribute("data-loved", "true");
  await open(card);
  await love.click();
  await expect(love).toHaveAttribute("aria-pressed", "false");
  await settled();
  expect(opened).toEqual([]);
  expect((await storyReactions(id)).map((r) => `${r.pillar}:${r.reaction}`)).toEqual(["home:love", "home:undo"]);
});

test("Not interested moves on to the next story, with Undo", async () => {
  const { id, title, card } = await seed("not interested button");
  opened.length = 0;
  await open(card);
  await reader().getByTestId("react-not-interested").click();
  await expect(reader().getByTestId("reader-title")).not.toHaveText(title);
  await expect(card).toHaveCount(0);
  const toast = page.getByTestId("feed-toast");
  await expect(toast).toContainText(`Not interested: ${title}`);
  const undo = page.getByTestId("feed-undo");
  await expect(undo).toBeInViewport({ ratio: 1 });
  await undo.click();
  await expect(toast).toHaveCount(0);
  await expect(card).toHaveCount(1);
  await settled();
  expect(opened).toEqual([]);
  expect((await storyReactions(id)).map((r) => r.reaction)).toEqual(["not_interested", "undo"]);
});

test("a story marked not interested stays gone after a reload", async () => {
  const { id, card } = await seed("stays gone");
  await open(card);
  await reader().getByTestId("react-not-interested").click();
  await settled();
  await page.reload();
  await expect(page.getByTestId("feed-latest")).toBeVisible();
  await expect(page.locator(`[data-story="${id}"]`)).toHaveCount(0);
  expect((await storyReactions(id)).map((r) => r.reaction)).toEqual(["not_interested"]);
});

test("opening the publisher writes one 'open' row", async () => {
  const { id, card } = await seed("open beacon");
  await open(card);
  const link = reader().getByTestId("feed-link");
  const [popup] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await popup.close();
  await expect.poll(async () => (await storyReactions(id)).map((r) => r.reaction), { timeout: 10_000 }).toEqual(["open"]);
  // A second open inside ten minutes is not more signal.
  const [again] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await again.close();
  await page.waitForTimeout(1500);
  expect((await storyReactions(id)).map((r) => r.reaction)).toEqual(["open"]);
});

test("the tabs on /news: For you is the default, Latest is one tap away", async () => {
  await page.goto("/news");
  await expect(page.getByTestId("feed-tab-for-you")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("feed-tab-latest")).not.toHaveAttribute("aria-current", "page");
  // For you never shows a test story, even to a marked request.
  await expect(page.getByTestId("feed-test")).toHaveCount(0);
  await page.getByTestId("feed-tab-latest").click();
  await expect(page).toHaveURL(/feed=latest/);
  await expect(page.getByTestId("feed-tab-latest")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("feed-latest")).toBeVisible();
});

test("/settings/feed shows the profile, the follows and the rebuilds", async () => {
  await page.goto("/settings/feed");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Feed profile");
  await expect(page.getByTestId("profile-pending")).toBeVisible();
  const follows = page.getByTestId("profile-follows");
  await expect(follows.getByTestId("follow").filter({ hasText: "Alabama Crimson Tide" })).toContainText("Near the top");
  await expect(follows.getByTestId("follow").filter({ hasText: "LeBron James" })).toHaveCount(1);
  const home = page.getByTestId("profile-home");
  if (await home.count()) {
    const counts = home.getByTestId("profile-counts");
    await expect(counts).toBeVisible();
    // The Not interested count is "Hidden": "Not interested" wrapped in a
    // quarter of 390 px, and "Skipped" read as no tap (owner, 2026-10-12).
    // Every label is one line.
    await expect(counts.locator("dt")).toHaveText(["Loved", "Hidden", "Opened", "Neutral"]);
    await expect(counts).not.toContainText(/Skipped|Not interested/);
    const history = page.getByTestId("profile-history-row");
    if (await history.count()) {
      await expect(history.first()).toContainText(/hidden \d+/);
      await expect(history.first()).not.toContainText(/not interested|skipped/i);
    }
    const heights = await counts.locator("dt").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(new Set(heights).size).toBe(1); // "Loved" is one line, so all are
    await expect(home.getByTestId("profile-seed")).toContainText(/seeds still make up \d+%/);
  }
});

test("a reaction on a test story never counts on /settings/feed", async () => {
  // 2026-10-12: "9 reactions since the last rebuild", all from these specs.
  await page.goto("/settings/feed");
  const pending = page.getByTestId("profile-pending");
  const before = await pending.textContent();
  const { card } = await seed("pending count");
  await open(card);
  await reader().getByTestId("react-love").click();
  await expect(reader().getByTestId("react-love")).toHaveAttribute("aria-pressed", "true");
  await settled();
  await page.goto("/settings/feed");
  await expect(pending).toHaveText(before!);
});
