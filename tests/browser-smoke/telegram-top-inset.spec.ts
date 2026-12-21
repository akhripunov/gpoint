import { expect, test, type Page } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

async function installFullscreen(page: Page) {
  await installMiniAppBrowserMocks(page);
  await page.route("https://telegram.org/js/telegram-web-app.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      const handlers = new Map();
      const app = window.Telegram?.WebApp || {};
      Object.assign(app, {
        platform: "ios", isFullscreen: true,
        viewportHeight: 844, viewportStableHeight: 844,
        safeAreaInset: { top: 24, bottom: 20, left: 0, right: 0 },
        contentSafeAreaInset: { top: 46, bottom: 0, left: 0, right: 0 },
        onEvent(name, fn) { handlers.set(name, fn); },
        offEvent(name) { handlers.delete(name); },
        __emit(name) { handlers.get(name)?.(); }
      });
      window.Telegram = { WebApp: app };
    `,
  }));
}

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("fullscreen scrolling never exposes page content in the device top inset", async ({ page, context }) => {
  await installFullscreen(page);
  await page.goto("/");
  const header = page.locator(".gpoint-app-header:visible");
  await expect(header).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gpoint-device-inset-top"))).toBe("24px");
  const strip = { x: 0, y: 0, width: 390, height: 24 };
  const initial = await page.screenshot({ clip: strip });
  // A high-contrast element makes any content leaking behind the native inset visible.
  await page.locator("main.page").evaluate(main => {
    const marker = document.createElement("div");
    marker.dataset.testid = "scroll-marker";
    marker.style.cssText = "height:1200px;background:#ff00ff";
    main.prepend(marker);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: 450 }] });
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 180, y: 450 - step * 25 }] });
    await page.waitForTimeout(20);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  const main = page.locator("main.page");
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(async () => Math.round((await header.boundingBox())!.y)).toBe(24);
  expect(await page.screenshot({ clip: strip })).toEqual(initial);
  await page.getByTestId("scroll-marker").evaluate(el => el.remove());
  await main.evaluate(el => { el.scrollTop = 0; });
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBe(0);
  expect(await page.screenshot({ clip: strip })).toEqual(initial);
});

test("native inset cover follows Telegram geometry across viewport sizes", async ({ page }) => {
  await installFullscreen(page);
  await page.goto("/");
  await expect(page.locator(".gpoint-app-header:visible")).toBeVisible();
  for (const [width, height, deviceTop, contentTop] of [[360, 800, 20, 42], [393, 852, 47, 48], [430, 932, 59, 48]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(({ height, deviceTop, contentTop }) => {
      const app = (window as any).Telegram.WebApp;
      app.viewportHeight = height;
      app.safeAreaInset.top = deviceTop;
      app.contentSafeAreaInset.top = contentTop;
      app.__emit("safeAreaChanged");
      app.__emit("contentSafeAreaChanged");
      app.__emit("viewportChanged");
    }, { height, deviceTop, contentTop });
    await expect.poll(() => page.locator(".app-shell").evaluate(el =>
      parseFloat(getComputedStyle(el, "::before").height))).toBe(deviceTop + contentTop);
    await expect.poll(async () => Math.round((await page.locator(".gpoint-app-header:visible").boundingBox())!.y)).toBe(deviceTop);
  }
});
