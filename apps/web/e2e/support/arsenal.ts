import { expect, type Locator, type Page } from "@playwright/test";

// Handling the Arsenal's cards (the daily pack, Dec 29): the pack is ripped
// open once a day, a phone shows one card at a time, a card turns over for
// its line and its star, and "The story" opens everything behind it.

export async function openPack(page: Page) {
  const rip = page.getByTestId("pack-rip");
  await expect(rip.or(page.getByTestId("arsenal-cards"))).toBeVisible();
  if (await rip.isVisible()) await rip.click();
  await expect(page.getByTestId("arsenal-cards")).toBeVisible();
}

/** Brings a pack card to the top (phone); a binder or Arm me card is already in reach. */
async function reach(page: Page, card: Locator) {
  if (await card.getAttribute("data-current") === null) return;
  for (let i = 0; i < 4 && (await page.getByTestId("pack-back").isEnabled()); i++) await page.getByTestId("pack-back").click();
  for (let i = 0; i < 4 && (await card.getAttribute("data-current")) !== "true"; i++) await page.getByTestId("pack-next").click();
}

export async function turnOver(page: Page, card: Locator) {
  await reach(page, card);
  if ((await card.getAttribute("data-over")) !== "true") await card.getByTestId("pack-front").click();
  await expect(card).toHaveAttribute("data-over", "true");
}

export async function openStory(page: Page, card: Locator) {
  if (await card.locator("dialog").isVisible()) return;
  await turnOver(page, card);
  await card.getByTestId("card-story").click();
  await expect(card.locator("dialog")).toBeVisible();
}
