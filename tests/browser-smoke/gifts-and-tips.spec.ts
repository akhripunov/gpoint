import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

const screenshotDir = process.env.GPOINT_GIFTS_SCREENSHOT_DIR ?? "/private/tmp/gpoint-gifts-tips-stage-a";
const creator = { id: "gift-test-creator", displayName: "Models Hub", slug: "models_hub", bio: "", status: "APPROVED" };

async function installCreatorEarningsFixture(page: Parameters<typeof installMiniAppBrowserMocks>[0]) {
  await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5399/creator/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path === "/creator/me"
      ? { creator, creatorRegistered: true, vip: null }
      : path === "/creator/me/dashboard"
        ? { creator, channel: null, stats: null, importedPosts: [] }
        : path === "/creator/me/telegram-channel"
          ? { id: "gift-test-channel", title: "Models Hub", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false }
          : path === "/creator/me/analytics"
            ? { followers: 0, profileViews: 0, activeChats: 0 }
            : path === "/creator/me/earnings"
              ? { creatorId: creator.id, screenStatus: "ready", accounting: { status: "unavailable", unit: "XTR", thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: "not_active" }, payments: { status: "disabled", unit: "XTR" }, sources: { conversations: "coming_soon", paidContent: "coming_soon", tips: "coming_soon", referrals: "coming_soon" } }
              : undefined;
    if (data === undefined) { await route.fallback(); return; }
    await route.fulfill({ json: data });
  });
}

test("Tips details use honest unavailable values and fit the four mobile viewports", async ({ page }) => {
  await installCreatorEarningsFixture(page);
  await mkdir(screenshotDir, { recursive: true });
  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await expect(dashboard.getByRole("tab", { name: "Earnings", exact: true })).toBeVisible();
  await dashboard.getByRole("tab", { name: "Earnings", exact: true }).click();
  await page.getByRole("button", { name: "Tips, open earnings details" }).click();
  const detail = page.getByRole("region", { name: "Tips earnings details" });
  await expect(detail).toBeVisible();
  await expect(detail.getByText("Receive virtual gifts and Stars from your audience. You earn 80% of eligible gift payments, while GPoint retains a 20% platform fee.", { exact: true })).toBeVisible();
  for (const label of ["Gifts received", "Unique supporters", "Average gift value", "Your revenue share"]) await expect(detail.getByText(label, { exact: true })).toBeVisible();
  await expect(detail.locator(".creator-conversation-metric strong.is-accent")).toHaveText("80%");
  await expect(detail.getByText("No gifts received yet")).toBeVisible();
  await expect(detail.getByText("No earnings history yet")).toBeVisible();
  await expect(detail.getByText("Coming soon")).toHaveCount(0);
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === "http://127.0.0.1:5399") requests.push(`${request.method()} ${url.pathname}`);
  });

  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await page.screenshot({ path: join(screenshotDir, `tips-${width}x${height}.png`), fullPage: true });
    const historyEmpty = detail.locator(".creator-conversation-history-empty").last();
    await historyEmpty.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
    const navBox = await page.getByRole("navigation", { name: "Primary navigation" }).boundingBox();
    const historyBox = await historyEmpty.boundingBox();
    expect(navBox).not.toBeNull();
    expect(historyBox).not.toBeNull();
    expect(historyBox!.y + historyBox!.height).toBeLessThanOrEqual(navBox!.y);
    await page.screenshot({ path: join(screenshotDir, `tips-${width}x${height}-history.png`) });
  }
  expect(requests.some((request) => /gift|invoice|payment/i.test(request))).toBe(false);
  await detail.getByRole("button", { name: "Back to revenue sources" }).click();
  await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
});

test("Gift sheet preserves the message draft and shows a clearly marked confirmed fixture card", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { existingHistory: true });
  await mkdir(screenshotDir, { recursive: true });
  const requests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === "http://127.0.0.1:5399") requests.push(`${request.method()} ${url.pathname}`);
  });
  await page.goto("/messages/models_hub?giftFixture=1&giftEventFixture=1", { waitUntil: "domcontentloaded" });
  const composer = page.getByRole("textbox", { name: "Message" });
  await expect(composer).toBeVisible();
  const giftTrigger = page.getByRole("button", { name: "Send a gift" });
  await expect(giftTrigger).toBeVisible();
  await page.screenshot({ path: join(screenshotDir, "chat-gift-button-390x844.png"), fullPage: true });
  await composer.fill("Draft stays here");
  const composerHeight = (await page.locator(".chat-composer").boundingBox())!.height;
  expect(composerHeight).toBeGreaterThanOrEqual(68);
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const triggerBox = await giftTrigger.boundingBox();
    expect(triggerBox?.width).toBeGreaterThanOrEqual(44);
    expect(triggerBox?.height).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await giftTrigger.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("heading", { name: "Send a gift" })).toBeVisible();
  await expect(drawer.getByText("Show your appreciation to Models Hub")).toBeVisible();
  await expect(drawer.getByRole("button", { name: /Rose/ })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: join(screenshotDir, "gift-catalog-final-390x844.png") });
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const sheetBox = await page.locator(".gift-sheet").boundingBox();
    expect(sheetBox?.x).toBeGreaterThanOrEqual(0);
    expect(sheetBox!.x + sheetBox!.width).toBeLessThanOrEqual(width + 1);
    await expect(drawer.locator(".gift-catalog-item")).toHaveCount(4);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await drawer.getByRole("button", { name: /Teddy/ }).click();
  await expect(drawer.getByRole("button", { name: "Send gift · 500 Stars" })).toBeDisabled();
  const customAmount = drawer.getByRole("textbox", { name: "Custom amount in Stars" });
  await expect(customAmount).toHaveAttribute("inputmode", "numeric");
  for (const invalid of ["0", "-1", "1.5", "100001", "abc"]) {
    await customAmount.fill(invalid);
    await expect(customAmount).toHaveValue("");
  }
  await customAmount.fill("75");
  await expect(customAmount).toBeFocused();
  const focusColor = await customAmount.evaluate((input) => getComputedStyle(input).outlineColor);
  expect(focusColor).not.toBe("rgb(0, 0, 0)");
  expect(await customAmount.evaluate((input) => getComputedStyle(input).outlineWidth)).toBe("2px");
  await expect(drawer.getByRole("button", { name: "Send gift · 75 Stars" })).toBeDisabled();
  await page.screenshot({ path: join(screenshotDir, "gift-sheet-390x844.png"), fullPage: true });
  await page.screenshot({ path: join(screenshotDir, "gift-custom-amount-focus-390x844.png") });
  await page.setViewportSize({ width: 390, height: 510 });
  await page.evaluate(() => document.documentElement.style.setProperty("--gpoint-safe-bottom", "24px"));
  await customAmount.focus();
  const keyboardLayout = await page.locator(".gpoint-drawer-viewport").evaluate((viewport) => ({
    bottomInset: getComputedStyle(viewport).paddingBottom,
    panelHeight: viewport.querySelector<HTMLElement>(".gift-sheet")!.getBoundingClientRect().height,
    scrollHeight: viewport.querySelector<HTMLElement>(".gift-sheet")!.scrollHeight,
    clientHeight: viewport.querySelector<HTMLElement>(".gift-sheet")!.clientHeight,
    viewportHeight: innerHeight,
  }));
  expect(keyboardLayout.bottomInset).toBe("24px");
  expect(keyboardLayout.panelHeight).toBeLessThanOrEqual(keyboardLayout.viewportHeight);
  expect(keyboardLayout.scrollHeight).toBeGreaterThan(keyboardLayout.clientHeight);
  const closeBox = await drawer.getByRole("button", { name: "Close" }).boundingBox();
  expect(closeBox!.y).toBeGreaterThanOrEqual(0);
  expect(closeBox!.y + closeBox!.height).toBeLessThanOrEqual(keyboardLayout.viewportHeight);
  const drawerBeforeScroll = await page.locator(".gift-sheet").evaluate((panel) => panel.scrollTop);
  await page.locator(".gift-sheet").evaluate((panel) => panel.scrollTop = panel.scrollHeight);
  await expect.poll(() => page.locator(".gift-sheet").evaluate((panel) => panel.scrollTop)).toBeGreaterThan(drawerBeforeScroll);
  await page.locator(".gift-sheet").evaluate((panel) => panel.scrollTop = 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: join(screenshotDir, "gift-sheet-keyboard-emulated-390x510.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(composer).toHaveValue("Draft stays here");
  const event = page.getByRole("article", { name: /Rose gift, 100 Stars, Confirmed/ });
  await expect(event).toBeVisible();
  await expect(event.getByText("Confirmed fixture · not a real payment")).toBeVisible();
  const eventRow = event.locator("..");
  await expect(eventRow).toHaveClass(/mine/);
  const chronology = await page.locator(".chat-message-row").evaluateAll((rows) => rows.map((row) => row.textContent));
  expect(chronology.findIndex((text) => text?.includes("Previously saved message"))).toBeLessThan(chronology.findIndex((text) => text?.includes("Gift sent")));
  expect(chronology.findIndex((text) => text?.includes("Gift sent"))).toBeLessThan(chronology.findIndex((text) => text?.includes("Previously saved reply")));
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const rowBox = await eventRow.boundingBox();
    const cardBox = await event.boundingBox();
    expect(cardBox!.x + cardBox!.width).toBeGreaterThan(rowBox!.x + rowBox!.width - 20);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(screenshotDir, "gift-event-test-fixture-390x844.png"), fullPage: true });
  expect(requests.some((request) => /gift|invoice|payment/i.test(request))).toBe(false);
});

test("public model profile uses the shared gift sheet and hides self-gifting", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await mkdir(screenshotDir, { recursive: true });
  await page.goto("/model/models_hub?giftFixture=1", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  const giftButton = page.getByRole("button", { name: "Send a gift" });
  await expect(giftButton).toBeVisible();
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const buttonBox = await giftButton.boundingBox();
    expect(buttonBox?.width).toBeGreaterThanOrEqual(44);
    expect(buttonBox?.height).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(screenshotDir, "public-model-profile-390x844.png"), fullPage: true });
  await giftButton.click();
  const fixtureDrawer = page.getByRole("dialog");
  await expect(fixtureDrawer.getByRole("heading", { name: "Send a gift" })).toBeVisible();
  await fixtureDrawer.getByRole("button", { name: "Close" }).click();

  await page.goto("/model/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  await page.getByRole("button", { name: "Send a gift" }).click();
  const unavailableDrawer = page.getByRole("dialog");
  await expect(unavailableDrawer.getByText("Gift catalog unavailable")).toBeVisible();
  await expect(unavailableDrawer.locator(".gift-catalog-item")).toHaveCount(0);
  await expect(unavailableDrawer.getByRole("button", { name: "Payments unavailable" })).toBeDisabled();
  await page.screenshot({ path: join(screenshotDir, "gift-unavailable-390x844.png"), fullPage: true });
  await unavailableDrawer.getByRole("button", { name: "Close" }).click();

  await page.route("http://127.0.0.1:5399/creators/models_hub", async (route) => route.fulfill({
    headers: { "access-control-allow-origin": "http://127.0.0.1:5389" },
    json: { ...creator, id: "browser-smoke-model-id", viewerOwnsCreator: true, posts: [], tags: [], following: false, followersCount: 0 },
  }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send a gift" })).toHaveCount(0);
});
