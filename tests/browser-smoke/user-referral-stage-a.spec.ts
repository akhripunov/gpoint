import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

const viewports = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 393, height: 852 },
  { width: 430, height: 932 },
];
const screenshotDir = process.env.USER_REFERRAL_SCREENSHOT_DIR ?? "test-results/browser-smoke/user-referral-stage-a";

async function openProfile(page: Page, query = "") {
  await page.goto(`/${query}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByText("MY PROFILE", { exact: true })).toBeVisible();
}

test("Premium fixtures render the five requested states responsively without adding production actions", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5199/creator/me", (route) => route.fulfill({ json: { creator: null } }));
  await mkdir(screenshotDir, { recursive: true });

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const state of ["free-trial", "ending-soon", "trial-ended", "bonus-active", "subscription-active"] as const) {
      await openProfile(page, `?premiumFixture=${state}`);
      const card = page.getByRole("region", { name: "GPoint Premium" });
      await expect(card).toHaveAttribute("data-premium-state", state);
      await expect(page.getByText("Development preview fixture", { exact: true })).toBeVisible();
      await expect(card.getByText("GPoint Premium", { exact: true })).toBeVisible();
      await expect(card.locator(".premium-state-indicator")).toBeVisible();
      const stateGeometry = await page.evaluate(() => {
        const title = document.querySelector<HTMLElement>(".premium-card-title")!.getBoundingClientRect();
        const stateIndicator = document.querySelector<HTMLElement>(".premium-state-indicator")!.getBoundingClientRect();
        return { title, stateIndicator };
      });
      expect(stateGeometry.title.right).toBeLessThanOrEqual(stateGeometry.stateIndicator.left);
      if (state !== "bonus-active") {
        const purchaseAction = card.getByRole("button", { name: /Subscribe|Manage subscription/ });
        await expect(purchaseAction).toBeDisabled();
        if (state !== "subscription-active") {
          expect(await purchaseAction.evaluate((button) => getComputedStyle(button).color)).toBe("rgb(23, 20, 22)");
        }
      }
      if (state === "bonus-active") await expect(card.getByRole("button")).toHaveCount(0);
      if (state === "free-trial") await expect(card.getByText("2 days 14 hours", { exact: true })).toBeVisible();
      if (state === "ending-soon") await expect(card.getByText("14 hours left", { exact: true })).toBeVisible();
      if (state === "ending-soon") await expect(card.getByText("Your free access ends soon.", { exact: true })).toHaveCount(0);
      if (["free-trial", "ending-soon", "bonus-active"].includes(state)) await expect(card.locator(".premium-progress-track")).toBeVisible();
      if (["trial-ended", "subscription-active"].includes(state)) await expect(card.locator(".premium-progress-track")).toHaveCount(0);
      if (state === "ending-soon") await expect(card.getByRole("button", { name: "Invite a friend" })).toBeVisible();
      if (state === "trial-ended") await expect(card.getByRole("button", { name: "Invite a friend" })).toBeVisible();
      if (state === "bonus-active") await expect(card.getByText("Referral reward applied · +3 days", { exact: true })).toBeVisible();
      if (state === "bonus-active") await expect(card.locator(".premium-reward-icon")).toHaveCount(0);
      if (state === "subscription-active") await expect(card.getByText("Your subscription is active.", { exact: true })).toBeVisible();
      const dimensions = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: window.innerWidth,
        card: document.querySelector<HTMLElement>(".profile-premium-card")!.getBoundingClientRect().toJSON(),
      }));
      expect(dimensions.width).toBeLessThanOrEqual(viewport.width);
      expect(dimensions.card.x).toBeGreaterThanOrEqual(0);
      expect(dimensions.card.right).toBeLessThanOrEqual(viewport.width + 1);
      await page.screenshot({ path: join(screenshotDir, `premium-${state}-${viewport.width}x${viewport.height}.png`), fullPage: true });
    }
    await openProfile(page, "?premiumFixture=bonus-active&premiumTimerFixture=30-days");
    const longTimerCard = page.getByRole("region", { name: "GPoint Premium" });
    await expect(longTimerCard.getByText("30 days", { exact: true })).toBeVisible();
    await expect(longTimerCard.locator(".premium-progress-track")).toHaveCount(0);
    const longTimer = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      card: document.querySelector<HTMLElement>(".profile-premium-card")!.getBoundingClientRect().toJSON(),
    }));
    expect(longTimer.width).toBeLessThanOrEqual(viewport.width);
    expect(longTimer.card.right).toBeLessThanOrEqual(viewport.width + 1);
    await page.screenshot({ path: join(screenshotDir, `premium-bonus-30-days-${viewport.width}x${viewport.height}.png`), fullPage: true });
  }
  expect(errors).toEqual([]);
});

test("Profile entry, disabled subscription state, referral history, and navigation work at all mobile widths", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5199/creator/me", (route) => route.fulfill({ json: { creator: null } }));
  await page.route("http://127.0.0.1:5199/me/stars/transactions**", (route) => route.fulfill({ json: { paymentsEnabled: false, unit: "XTR", items: [], nextCursor: null } }));
  await mkdir(screenshotDir, { recursive: true });

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await openProfile(page);
    await expect(page.locator(".profile-setting-row").filter({ hasText: "Payment history" })).toBeVisible();
    await expect(page.locator(".profile-setting-row").filter({ hasText: "Invite friends" })).toBeVisible();
    await expect(page.locator(".profile-setting-row").filter({ hasText: "Settings" })).toBeVisible();
    await expect(page.getByRole("region", { name: "GPoint Premium" })).toContainText("Your Premium details will appear here.");
    await page.screenshot({ path: join(screenshotDir, `premium-production-unavailable-${viewport.width}x${viewport.height}.png`), fullPage: true });

    if (viewport.width === 390) {
      await page.locator(".profile-setting-row").filter({ hasText: "Payment history" }).click();
      await expect(page.getByRole("heading", { name: "Payment history" })).toBeVisible();
      await page.getByRole("button", { name: "Back to profile" }).click();
      await expect(page.getByText("MY PROFILE", { exact: true })).toBeVisible();
    }

    await page.locator(".profile-space-block").scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(screenshotDir, `your-space-${viewport.width}x${viewport.height}.png`) });
    await page.locator(".profile-setting-row").filter({ hasText: "Invite friends" }).click();
    const referral = page.getByRole("region", { name: "Invite friends" });
    await expect(referral).toBeVisible();
    await expect(referral.getByRole("heading", { name: "Get 3 free days" })).toBeVisible();
    await expect(referral.getByText("Personal invitation links aren’t available yet.", { exact: true })).toBeVisible();
    await expect(referral.getByRole("button", { name: "Share invite link" })).toBeDisabled();
    await expect(referral.getByRole("button", { name: "Copy link" })).toBeDisabled();
    await expect(referral.getByText("No referrals yet.", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await page.screenshot({ path: join(screenshotDir, `invite-friends-${viewport.width}x${viewport.height}.png`) });
    const emptyHistory = referral.getByRole("region", { name: "Referral history" });
    await emptyHistory.scrollIntoViewIfNeeded();
    const emptyHistoryGeometry = await page.evaluate(() => ({
      history: document.querySelector<HTMLElement>(".user-referral-history")!.getBoundingClientRect().toJSON(),
      navigation: document.querySelector<HTMLElement>(".gpoint-bottom-nav")!.getBoundingClientRect().toJSON(),
    }));
    expect(emptyHistoryGeometry.history.bottom).toBeLessThanOrEqual(emptyHistoryGeometry.navigation.top);
    await expect(emptyHistory.getByText("No referrals yet.", { exact: true })).toBeVisible();
    await page.screenshot({ path: join(screenshotDir, `invite-friends-history-scroll-${viewport.width}x${viewport.height}.png`) });
    const overflow = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, body: document.body.scrollWidth, viewport: innerWidth }));
    expect(overflow.document).toBeLessThanOrEqual(viewport.width);
    expect(overflow.body).toBeLessThanOrEqual(viewport.width);
    await referral.getByRole("button", { name: "Back" }).click();
    await expect(page.getByText("MY PROFILE", { exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("all referral-history statuses remain synthetic and the fixture screen is responsive", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5199/creator/me", (route) => route.fulfill({ json: { creator: null } }));
  await mkdir(screenshotDir, { recursive: true });

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await openProfile(page, "?referralFixture=history-populated");
    await page.locator(".profile-setting-row").filter({ hasText: "Invite friends" }).click();
    const referral = page.getByRole("region", { name: "Invite friends" });
    const history = referral.getByRole("region", { name: "Referral history" });
    for (const state of ["Pending", "Qualified", "Reward added", "Not eligible"]) await expect(history.getByText(state, { exact: true })).toBeVisible();
    await expect(referral.getByRole("region", { name: "Referral statistics" })).toContainText("4");
    await expect(referral.getByText("Development preview fixture", { exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(overflow).toBeLessThanOrEqual(viewport.width);
    await history.scrollIntoViewIfNeeded();
    const historyGeometry = await page.evaluate(() => ({
      history: document.querySelector<HTMLElement>(".user-referral-history")!.getBoundingClientRect().toJSON(),
      navigation: document.querySelector<HTMLElement>(".gpoint-bottom-nav")!.getBoundingClientRect().toJSON(),
    }));
    expect(historyGeometry.history.bottom).toBeLessThanOrEqual(historyGeometry.navigation.top);
    await page.screenshot({ path: join(screenshotDir, `referral-history-fixture-${viewport.width}x${viewport.height}.png`) });
  }
  expect(errors).toEqual([]);
});

test("Premium and the AI chat preview share Invite friends and preserve the real chat composer", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { chatHistoryAccepted: true, existingHistory: true });
  await mkdir(screenshotDir, { recursive: true });
  await page.setViewportSize({ width: 390, height: 844 });

  await openProfile(page, "?premiumFixture=ending-soon");
  const premium = page.getByRole("region", { name: "GPoint Premium" });
  await premium.getByRole("button", { name: "Invite a friend" }).click();
  await expect(page.getByRole("region", { name: "Invite friends" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("region", { name: "GPoint Premium" })).toHaveAttribute("data-premium-state", "ending-soon");

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto("/messages/models_hub?trialEnded=1", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "Free access ended preview" })).toBeVisible();
    await page.screenshot({ path: join(screenshotDir, `ai-chat-trial-ended-${viewport.width}x${viewport.height}.png`) });
    if (viewport.width !== 390) continue;
    const composer = page.getByRole("textbox", { name: "Message" });
    await composer.fill("Keep this draft while I check referrals");
    const send = page.getByRole("button", { name: "Send message" });
    await expect(send).toBeEnabled();
    await page.getByRole("region", { name: "Free access ended preview" }).getByRole("button", { name: "Invite a friend" }).click();
    await expect(page.getByRole("region", { name: "Invite friends" })).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await expect(composer).toHaveValue("Keep this draft while I check referrals");
    await expect(send).toBeEnabled();
  }
});

test("unknown preview query values do not activate any state", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5199/creator/me", (route) => route.fulfill({ json: { creator: null } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await openProfile(page, "?premiumFixture=unknown&referralFixture=unknown&trialEnded=1");
  await expect(page.getByRole("region", { name: "GPoint Premium" })).toHaveAttribute("data-premium-state", "unavailable");
  await expect(page.getByRole("region", { name: "GPoint Premium" }).getByText("Your Premium details will appear here.", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
