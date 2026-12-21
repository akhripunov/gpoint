import { expect, test, type Page } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function installTelegram(page: Page, fullscreen = true) {
  await installMiniAppBrowserMocks(page);
  await page.route("https://telegram.org/js/telegram-web-app.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `Object.assign(window.Telegram.WebApp, {
      platform: "ios", isFullscreen: ${fullscreen}, viewportHeight: 844, viewportStableHeight: 844,
      safeAreaInset: { top: 24, bottom: 20, left: 0, right: 0 },
      contentSafeAreaInset: { top: 46, bottom: 0, left: 0, right: 0 }, onEvent() {}, offEvent() {}
    });`,
  }));
}

async function swipe(page: Page, from: number, to: number, check?: (step: number) => Promise<void>) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: from }] });
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 180, y: from + (to - from) * step / 8 }] });
    await page.waitForTimeout(20);
    await check?.(step);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("model profile keeps the Telegram header outside the scrolling content during pull-down", async ({ page }) => {
  await installTelegram(page);
  await page.goto("/model/models_hub");
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  const header = page.locator(".gpoint-app-header:visible");
  const main = page.locator(".app-shell > main.page");
  await expect.poll(() => header.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator(".app-shell > .gpoint-app-header")).toHaveCount(1);
  await expect(main).toHaveCSS("overflow-y", "auto");
  await expect(header).toHaveCount(1);
  const initial = await header.boundingBox();
  expect(initial?.y).toBe(24);
  const strip = { x: 0, y: 0, width: 390, height: 80 };
  const initialPixels = await page.screenshot({ clip: strip });
  const checkHeader = async (step: number) => {
    expect(await header.boundingBox()).toEqual(initial);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    if (step === 4) expect(await page.screenshot({ clip: strip })).toEqual(initialPixels);
  };
  await swipe(page, 350, 600, checkHeader);
  expect(await header.boundingBox()).toEqual(initial);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await swipe(page, 600, 300, checkHeader);
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(30);
  expect(await header.boundingBox()).toEqual(initial);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("shared header stays unchanged while swiping the feed, explore and profile", async ({ page }) => {
  await installTelegram(page);
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  const header = page.locator(".app-shell > .gpoint-app-header");
  await expect(header.locator("img")).toBeVisible();
  const initial = await header.boundingBox();
  expect(initial?.y).toBe(24);
  for (const screen of ["For You", "Explore", "Profile"]) {
    await nav.getByRole("button", { name: new RegExp(`^${screen}`) }).click();
    const main = page.locator(".app-shell > main.page");
    await expect(main).toHaveCSS("overflow-y", "auto");
    await main.evaluate(el => {
      const spacer = document.createElement("div");
      spacer.dataset.testid = "scroll-spacer";
      spacer.style.height = "1600px";
      el.appendChild(spacer);
    });
    const checkHeader = async () => {
      expect(await header.boundingBox()).toEqual(initial);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    };
    await swipe(page, 350, 600, checkHeader);
    await swipe(page, 600, 300, checkHeader);
    await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(30);
    await page.getByTestId("scroll-spacer").evaluate(el => el.remove());
  }
});

test("opening a model after scrolling starts the new page at the top", async ({ page }) => {
  await installTelegram(page);
  await page.goto("/");
  const creator = page.locator(".post-creator").first();
  await expect(creator).toBeVisible();
  const main = page.locator(".app-shell > main.page");
  await main.evaluate(el => { el.scrollTop = 250; });
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
  await creator.evaluate(el => (el as HTMLButtonElement).click());
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBe(0);
});

test("the header is also fixed when Telegram opens a non-fullscreen WebView", async ({ page }) => {
  await installTelegram(page, false);
  await page.goto("/");
  const header = page.locator(".app-shell > .gpoint-app-header");
  const main = page.locator(".app-shell > main.page");
  await expect(header.locator("img")).toBeVisible();
  await expect(main).toHaveCSS("overflow-y", "auto");
  await main.evaluate(el => {
    const spacer = document.createElement("div");
    spacer.style.height = "1600px";
    el.appendChild(spacer);
  });
  const initial = await header.boundingBox();
  const checkHeader = async () => {
    expect(await header.boundingBox()).toEqual(initial);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  };
  await swipe(page, 350, 600, checkHeader);
  await swipe(page, 600, 300, checkHeader);
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(30);
});
