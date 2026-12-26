import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { test, type Page } from "@playwright/test";

const apiBase = process.env.GPOINT_E2E_API_URL ?? "http://127.0.0.1:3013";
const viewports = [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 393, height: 852 }, { width: 430, height: 932 }];
const initialInsets = { device: 59, content: 46 };

const apiResponse = (url: string) => {
  const pathname = new URL(url).pathname.replace(/^\/__mock-api/, "");
  if (pathname === "/app-age/state") return { required: false, eligible: true, status: "verified", method: "e2e", selfAttestationAllowed: false };
  if (pathname === "/auth/browser") return { accessToken: "header-geometry-test-token" };
  if (pathname === "/me") return { id: "header-test-user", displayName: "Test User", username: "test", initials: "TU", avatarColor: 1 };
  if (pathname === "/messages/unread") return { items: [], totalUnread: 0 };
  if (pathname === "/messages/state") return { enabled: true };
  if (pathname === "/messages") return { items: [], nextCursor: null };
  if (pathname === "/creator/me") return { creator: { id: "creator-test", slug: "kristina", displayName: "Kristina", status: "APPROVED" }, creatorRegistered: true, vip: null };
  if (pathname === "/creator/me/telegram-channel") return { status: "CONNECTED", title: "Test channel" };
  if (pathname === "/creator/me/dashboard") return { creator: { id: "creator-test", slug: "kristina", displayName: "Kristina" }, channel: { status: "CONNECTED" }, stats: null, importedPosts: [] };
  if (pathname === "/creator/me/personas") return { items: [{ id: "creator-test", slug: "kristina", displayName: "Kristina", status: "ACTIVE", isTestPersona: false, telegramConnected: true, provisioned: true }] };
  if (pathname === "/creator/me/persona-genome") return { creatorId: "creator-test", card: null, provisioned: true, provisioning: false, provisioningAvailable: true };
  if (pathname.endsWith("/test-chat")) return { enabled: true, started: false, items: [], remaining: 0 };
  if (pathname.startsWith("/creator/me/")) return { items: [], sessions: [], entries: [], messages: [], stats: null, creator: { id: "creator-test", slug: "kristina", displayName: "Kristina" }, channel: { status: "CONNECTED" } };
  if (pathname === "/creators/kristina") return { id: "creator-test", slug: "kristina", displayName: "Kristina", bio: null, avatarUrl: null, coverUrl: null, channelAvatarUrl: null, verified: false, vipPriceStars: null, tags: [], posts: [], following: false, followersCount: 0 };
  return { items: [], posts: [], reels: [], following: [], preferences: [], stats: null };
};

async function mockApi(page: Page) {
  await page.route(apiBase + "/**", async (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
    body: JSON.stringify(apiResponse(route.request().url())),
  }));
}

// Both desktop and mobile CI projects exist. This contract explicitly creates
// its own mobile contexts at all target sizes; run it once, not twice.
for (const viewport of viewports) {
  test("Telegram header geometry " + viewport.width + "x" + viewport.height, async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name === "chromium-mobile", "explicit mobile contexts cover all target widths");
    assert.ok(baseURL);
    const outputDir = testInfo.outputPath("header-geometry");
    await mkdir(outputDir, { recursive: true });
    const { width, height } = viewport;
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await page.addInitScript(({ device, content, height }) => {
      const listeners = new Map();
      const app = {
        version: "8.0", platform: "ios", isFullscreen: true,
        viewportHeight: height, viewportStableHeight: height,
        safeAreaInset: { top: device, right: 0, bottom: 34, left: 0 },
        contentSafeAreaInset: { top: content, right: 0, bottom: 0, left: 0 },
        initData: "geometry-test", initDataUnsafe: { user: { id: 1 } },
        onEvent(name, fn) { const set = listeners.get(name) ?? new Set(); set.add(fn); listeners.set(name, set); },
        offEvent(name, fn) { listeners.get(name)?.delete(fn); },
        ready() {}, isVersionAtLeast() { return false; }, disableVerticalSwipes() {},
        __setInsets(nextDevice, nextContent) {
          this.safeAreaInset.top = nextDevice;
          this.contentSafeAreaInset.top = nextContent;
          for (const fn of listeners.get("contentSafeAreaChanged") ?? []) fn();
          for (const fn of listeners.get("safeAreaChanged") ?? []) fn();
        },
      };
      (window as any).Telegram = { WebApp: app };
      (window as any).__gpointTelegram = app;
    }, { ...initialInsets, height });
    await page.route("https://telegram.org/js/telegram-web-app.js", (route) => route.abort());
    await mockApi(page);
    await page.goto(baseURL, { waitUntil: "networkidle" });
    await page.waitForSelector(".gpoint-logo-monogram img:visible", { state: "visible" });

    const check = async (label: string, screenshot = false) => {
      const measurement = await page.locator(".gpoint-logo-monogram img:visible").first().evaluate((image) => {
        const logo = image.closest(".gpoint-logo-monogram");
        const header = logo.closest(".gpoint-app-header");
        const rect = logo.getBoundingClientRect();
        const imageRect = image.getBoundingClientRect();
        const headerRect = header.getBoundingClientRect();
        const firstSelectors = [".feed-tabs", ".explore-heading", ".messages-search", ".gpoint-profile-mode-switch", ".creator-dashboard-tabs", ".creator-messages-heading", ".my-ai-test-chat-header", ".model-profile-main"];
        const firstContent = firstSelectors.map((selector) => document.querySelector(selector)).find((element) => element && element.getBoundingClientRect().height > 0);
        const content = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gpoint-content-inset-top")) || 0;
        const device = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gpoint-device-inset-top")) || 0;
        return {
          x: rect.x, y: rect.y, logoBoxWidth: rect.width, height: rect.height,
          imageWidth: imageRect.width, centerX: rect.x + rect.width / 2, centerY: rect.y + rect.height / 2,
          expectedCenterY: device + content / 2,
          headerY: headerRect.y, headerHeight: headerRect.height,
          position: getComputedStyle(header).position, top: getComputedStyle(header).top,
          headerPadding: getComputedStyle(header).padding,
          headerClasses: header.className,
          firstContentY: firstContent?.getBoundingClientRect().y ?? null,
          firstContentSelector: firstContent ? firstSelectors.find((selector) => document.querySelector(selector) === firstContent) : null,
          modeSwitchY: document.querySelector(".gpoint-profile-mode-switch")?.getBoundingClientRect().y ?? null,
          shellY: header.closest(".app-shell")?.getBoundingClientRect().y ?? null,
          shellPaddingTop: getComputedStyle(header.closest(".app-shell")).paddingTop,
          scrollY: window.scrollY,
          searchY: document.querySelector(".messages-search")?.getBoundingClientRect().y ?? null,
          tg: document.documentElement.hasAttribute("data-telegram-fullscreen"),
        };
      });
      assert.ok(Math.abs(measurement.centerX - width / 2) <= 1, `${label} ${width}px: horizontal center ${measurement.centerX}`);
      assert.ok(Math.abs(measurement.centerY - measurement.expectedCenterY) <= 1, `${label} ${width}px: ${JSON.stringify(measurement)}`);
      assert.ok(Math.abs(measurement.imageWidth - 46) <= 0.5, `${label}: logo image width ${measurement.imageWidth}`);
      assert.ok(measurement.firstContentY === null || measurement.firstContentY >= measurement.expectedCenterY + 24 - 1, `${label} ${width}px: content overlaps logo: ${JSON.stringify(measurement)}`);
      if (screenshot) await page.screenshot({ path: path.join(outputDir, `${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-${width}x${height}.png`), fullPage: false });
      console.log("HEADER_GEOMETRY", label, width, JSON.stringify(measurement));
      return measurement;
    };

    const rootHeader = await check("for-you", width === 390);
    const feedTabsGeometry = async () => page.locator(".feed-tabs").evaluate((tabs) => {
      const rect = tabs.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    const forYouTabs = await feedTabsGeometry();
    await page.locator(".feed-tabs").getByRole("tab", { name: "Following", exact: true }).click();
    await page.waitForTimeout(100);
    await check("following", width === 390);
    const followingTabs = await feedTabsGeometry();
    assert.deepEqual(followingTabs, forYouTabs, `Following tabs should match For You geometry at ${width}px`);
    await page.getByRole("button", { name: /^Reels$/ }).click();
    await page.waitForTimeout(100);
    await check("reels", width === 390);
    await page.getByRole("button", { name: /^Explore$/ }).click();
    await page.waitForTimeout(100);
    await check("explore", width === 390);
    await page.getByRole("button", { name: /^Messages/ }).click();
    await page.waitForTimeout(100);
    const messages = await check("messages", width === 390);
    const searchRect = await page.locator(".messages-search").boundingBox();
    assert.ok(searchRect, "Messages search is required");
    assert.ok(Math.abs(searchRect.y - (messages.headerY + messages.headerHeight + 14)) <= 1, `Messages search gap ${searchRect.y - (messages.headerY + messages.headerHeight)}px`);
    await page.getByRole("button", { name: /^Profile$/ }).click();
    await page.waitForTimeout(150);
    const profile = await check("my-profile", width === 390);
    assert.ok(profile.modeSwitchY !== null && profile.modeSwitchY >= profile.headerY + profile.headerHeight, "Profile mode switch missing or overlaps header");
    const creatorToggle = page.getByRole("tab", { name: /Creator Dashboard/ });
    await creatorToggle.waitFor({ state: "visible" });
    {
      await creatorToggle.click();
      await page.waitForTimeout(180);
      const dashboard = await check("creator-dashboard", width === 390);
      for (const key of ["headerY", "headerHeight", "position", "top", "headerPadding"]) {
        assert.equal(dashboard[key], rootHeader[key], `Creator Dashboard and root header differ in ${key} at ${width}px`);
      }
      assert.ok(dashboard.modeSwitchY !== null && dashboard.modeSwitchY >= dashboard.headerY + dashboard.headerHeight, "Creator mode switch missing or overlaps header");
      await page.getByRole("tab", { name: "My Profile", exact: true }).click();
      await check("my-profile-return");
      await creatorToggle.click();
      await page.getByRole("tab", { name: "Messages", exact: true }).click();
      await page.waitForTimeout(150);
      await check("creator-messages", width === 390);
      await page.getByRole("tab", { name: "My AI", exact: true }).click();
      await page.waitForTimeout(150);
      const startChat = page.getByRole("button", { name: /Start test chat/ });
      await startChat.waitFor({ state: "visible" });
      {
        await startChat.click();
        await page.waitForTimeout(150);
        await check("my-ai-test-chat", width === 390);
      }
    }
    await page.goto(`${baseURL}/model/kristina`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Kristina" }).waitFor({ state: "visible" });
    await page.waitForSelector(".gpoint-app-header .gpoint-logo-monogram img:visible", { state: "visible", timeout: 5000 });
    await check("model-profile", width === 390);

    if (width === 390) {
      await page.evaluate(() => (window as any).__gpointTelegram.__setInsets(61, 54));
      await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--gpoint-content-inset-top").trim() === "54px");
      const changed = await check("model-profile-inset-update");
      assert.ok(Math.abs(changed.expectedCenterY - (61 + 27)) <= 0.01, "inset update did not use device + half content inset");
    }
    await context.close();
  });
}

test("ordinary browser header geometry without Telegram SDK", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "chromium-mobile", "ordinary fallback verified once");
  assert.ok(baseURL);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.route("https://telegram.org/js/telegram-web-app.js", (route) => route.abort());
  await mockApi(page);
  await page.goto(baseURL, { waitUntil: "networkidle" });
  await page.waitForSelector(".gpoint-logo-monogram img:visible", { state: "visible" });
  const ordinary = await page.locator(".gpoint-logo-monogram img:visible").first().evaluate((image) => {
    const rect = image.closest(".gpoint-logo-monogram").getBoundingClientRect();
    const header = image.closest(".gpoint-app-header").getBoundingClientRect();
    return { centerX: rect.x + rect.width / 2, headerCenterY: header.y + header.height / 2, centerY: rect.y + rect.height / 2, fullscreen: document.documentElement.hasAttribute("data-telegram-fullscreen") };
  });
  assert.equal(ordinary.fullscreen, false);
  assert.ok(Math.abs(ordinary.centerX - 195) <= 1);
  assert.ok(Math.abs(ordinary.centerY - ordinary.headerCenterY) <= 1, "ordinary browser logo should use centered header fallback");
  console.log("HEADER_GEOMETRY ordinary-browser", JSON.stringify(ordinary));
  await context.close();
});
