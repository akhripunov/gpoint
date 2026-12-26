import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("shared viewport keeps the subscriber composer and history inside Telegram visible bounds", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { existingHistory: true, chatHistoryAccepted: true });
  await page.route("https://telegram.org/js/telegram-web-app.js", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      const handlers = new Map();
      const app = window.Telegram?.WebApp || {};
      Object.assign(app, {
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
  await page.goto("/messages/models_hub");
  const field = page.getByRole("textbox", { name: "Message" });
  await expect(field).toBeEnabled();
  async function setViewport(height: number, top: number, contentTop: number, side = 0) {
    await page.evaluate(({ height, top, contentTop, side }) => {
      const app = (window as any).Telegram.WebApp;
      app.viewportHeight = height;
      app.safeAreaInset.top = top;
      app.safeAreaInset.left = side;
      app.safeAreaInset.right = side;
      app.contentSafeAreaInset.top = contentTop;
      app.__emit("viewportChanged");
      app.__emit("safeAreaChanged");
      app.__emit("contentSafeAreaChanged");
    }, { height, top, contentTop, side });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gpoint-viewport-height").trim())).toBe(`${height}px`);
  }
  async function checkBounds(height: number, top: number, side = 0) {
    const bounds = await page.evaluate(() => {
      const rect = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
      };
      return { header: rect(".chat-header"), composer: rect(".chat-composer"), history: rect(".chat-history"), scrollWidth: document.documentElement.scrollWidth, width: innerWidth };
    });
    expect(bounds.header.top).toBeGreaterThanOrEqual(top - 1);
    expect(bounds.header.left).toBeGreaterThanOrEqual(side - 1);
    expect(bounds.composer.right).toBeLessThanOrEqual(bounds.width - side + 1);
    expect(bounds.composer.bottom).toBeLessThanOrEqual(height - 19);
    expect(bounds.history.height).toBeGreaterThan(0);
    expect(bounds.history.bottom).toBeLessThanOrEqual(bounds.composer.top + 1);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width);
  }
  await setViewport(844, 24, 46);
  await checkBounds(844, 70);
  await field.fill("Draft remains visible");
  await setViewport(450, 24, 46);
  await checkBounds(450, 70);
  await expect(field).toHaveValue("Draft remains visible");
  await setViewport(844, 24, 46);
  await checkBounds(844, 70);
  for (const [width, height] of [[360,800],[393,852],[430,932],[844,390]]) {
    await page.setViewportSize({width,height});
    await setViewport(height, 0, 0, width > height ? 24 : 0);
    await checkBounds(height, 0, width > height ? 24 : 0);
  }
  await page.getByRole("button", {name:"Back to messages"}).click();
  await expect(page.getByRole("region", {name:"Messages", exact:true})).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).overflowY)).not.toBe("hidden");
});

test("browser visual viewport resize works without native Telegram geometry", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.goto("/messages/models_hub");
  await expect(page.getByRole("textbox", {name:"Message"})).toBeEnabled();
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { configurable:true, value:440 });
    Object.defineProperty(vv, "offsetTop", { configurable:true, value:30 });
    vv.dispatchEvent(new Event("resize"));
  });
  await expect.poll(() => page.locator(".chat-screen").evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(440);
  const position = await page.locator(".chat-screen").evaluate(el => ({ top:el.getBoundingClientRect().top, bottom:el.getBoundingClientRect().bottom }));
  expect(position.top).toBeCloseTo(30,0);
  expect(position.bottom).toBeCloseTo(470,0);
  const bottom = await page.locator(".chat-composer").evaluate(el => el.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(471);
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { configurable:true, value:844 });
    Object.defineProperty(vv, "offsetTop", { configurable:true, value:0 });
    vv.dispatchEvent(new Event("resize"));
  });
  await expect.poll(() => page.locator(".chat-screen").evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(844);
});

test("subscriber composer uses an iOS-safe font size on mobile focus", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { existingHistory: true, chatHistoryAccepted: true });
  await page.goto("/messages/models_hub");
  const field = page.getByRole("textbox", { name: "Message" });
  await expect(field).toBeEnabled();
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await field.focus();
    await expect(field).toBeFocused();
    expect(await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    const bounds = await field.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await field.fill("Mobile draft");
  await expect(field).toHaveValue("Mobile draft");
});
