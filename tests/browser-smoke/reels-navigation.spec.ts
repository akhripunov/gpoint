import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("all primary screens share the same stationary bottom navigation", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route("https://telegram.org/js/telegram-web-app.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      const app = window.Telegram?.WebApp || {};
      Object.assign(app, {
        platform: "ios", isFullscreen: true,
        viewportHeight: 844, viewportStableHeight: 844,
        safeAreaInset: { top: 24, bottom: 20, left: 0, right: 0 },
        contentSafeAreaInset: { top: 46, bottom: 0, left: 0, right: 0 },
        onEvent() {}, offEvent() {}
      });
      window.Telegram = { WebApp: app };
    `,
  }));
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav).toBeVisible();
  const initial = (await nav.boundingBox())!;
  for (const name of ["For You", "Reels", "Messages", "Explore", "Profile", "For You"]) {
    await nav.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await expect(nav).toBeVisible();
    await expect(nav).toHaveCSS("position", "fixed");
    // Both the document and any independently scrolling content may move.
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      for (const element of document.querySelectorAll<HTMLElement>("main.page, .reels")) {
        element.scrollTop = element.scrollHeight;
      }
    });
    const box = (await nav.boundingBox())!;
    expect(box.x).toBeCloseTo(initial.x, 0);
    expect(box.y).toBeCloseTo(initial.y, 0);
    expect(box.y + box.height).toBeLessThanOrEqual(824);
    expect(await nav.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !!hit && el.contains(hit);
    })).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 700 });
  await expect.poll(async () => Math.round((await nav.boundingBox())!.y)).toBe(Math.round(initial.y - 144));
});

test("Reels swipes keep navigation visible and within the Telegram viewport", async ({ page, context }) => {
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
        offEvent(name, fn) { if (handlers.get(name) === fn) handlers.delete(name); },
        __emit(name) { handlers.get(name)?.(); }
      });
      window.Telegram = { WebApp: app };
    `,
  }));
  const cors = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" };
  const creator = { id: "creator", slug: "fixture", displayName: "Fixture", avatarUrl: null };
  const media = [{ id: "video", kind: "VIDEO", readUrl: "/media/assets/fixture-reel" }];
  await page.route("http://127.0.0.1:5399/reels", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
    return route.fulfill({ headers: cors, json: { items: ["one", "two", "three"].map(id => ({ id, creator, media })), nextCursor: null } });
  });
  await page.route("http://127.0.0.1:5389/media/assets/fixture-reel", route =>
    route.fulfill({ contentType: "video/webm", path: "tests/browser-smoke/fixtures/profile-preview.webm" }));
  await page.goto("/");
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  const viewer = page.locator(".reels-screen .reels");
  await expect(viewer.locator("video")).toHaveCount(3);
  const nav = page.locator(".reels-screen .gpoint-bottom-nav");
  async function checkNavigation(height: number, top = 0) {
    const geometry = await nav.evaluate(el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { top: r.top, bottom: r.bottom, hit: !!hit && el.contains(hit), scrollY: window.scrollY };
    });
    expect(geometry.top).toBeGreaterThanOrEqual(top);
    expect(geometry.bottom).toBeLessThanOrEqual(top + height);
    expect(geometry.hit).toBe(true);
    expect(geometry.scrollY).toBe(0);
    return geometry;
  }
  const initialNavigation = await checkNavigation(844);
  // A swipe outside the video must not scroll or rubber-band the WebView.
  const rootOverflow = await page.evaluate(() => [
    getComputedStyle(document.documentElement).overflowY,
    getComputedStyle(document.body).overflowY,
  ]);
  expect(rootOverflow).toEqual(["hidden", "hidden"]);
  const cdp = await context.newCDPSession(page);
  const box = (await viewer.boundingBox())!;
  const x = box.x + box.width / 2;
  const start = box.y + box.height * .8;
  const end = box.y + box.height * .2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: start }] });
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: start + (end - start) * step / 8 }] });
    await page.waitForTimeout(20);
    expect(await checkNavigation(844)).toEqual(initialNavigation);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => viewer.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await checkNavigation(844)).toEqual(initialNavigation);
  // Swiping back at the edge must not move the navigation or the document.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: end }] });
  for (let step = 1; step <= 8; step++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: end + (start - end) * step / 8 }] });
    await page.waitForTimeout(20);
    expect(await checkNavigation(844)).toEqual(initialNavigation);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => viewer.evaluate(el => el.scrollTop)).toBeLessThan(10);
  await cdp.detach();
  // Telegram may change its visible height while the gesture is in progress.
  await page.evaluate(() => {
    const app = (window as any).Telegram.WebApp;
    app.viewportHeight = 700;
    app.__emit("viewportChanged");
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gpoint-viewport-height").trim())).toBe("700px");
  await checkNavigation(700);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, value: 620 });
    Object.defineProperty(viewport, "offsetTop", { configurable: true, value: 30 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gpoint-viewport-height").trim())).toBe("620px");
  await checkNavigation(620, 30);
  await nav.getByRole("button", { name: "For You" }).click();
  await expect(page.locator(".feed-screen")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).overflowY)).toBe("hidden");
  await expect(page.locator(".feed-screen > main.page")).toHaveCSS("overflow-y", "auto");
});
