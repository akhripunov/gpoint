import { expect, test, type Page } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function installFullscreenMocks(page: Page) {
  await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5399/feed/following", route => route.fulfill({
    status: route.request().method() === "OPTIONS" ? 204 : 200,
    headers: {
      "access-control-allow-origin": "http://127.0.0.1:5389",
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET,OPTIONS",
      "access-control-allow-headers": "authorization,content-type",
    },
    ...(route.request().method() === "OPTIONS" ? {} : { json: { items: [], nextCursor: null } }),
  }));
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
}

test("primary screens share the same dark header and Telegram inset", async ({ page }, testInfo) => {
  await installFullscreenMocks(page);
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(nav).toBeVisible();
  const header = page.locator(".gpoint-app-header:visible");
  async function headerStyle() {
    await expect(header).toHaveCount(1);
    return header.evaluate(element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return { background: style.backgroundColor, image: style.backgroundImage, top: rect.top, height: rect.height };
    });
  }
  await nav.getByRole("button", { name: "Explore" }).click();
  const reference = await headerStyle();
  expect(reference.image).toBe("none");
  expect(reference.top).toBe(24);
  for (const screen of ["For You", "Reels", "Messages", "Profile", "Explore", "For You"]) {
    await nav.getByRole("button", { name: new RegExp(`^${screen}`) }).click();
    expect(await headerStyle()).toEqual(reference);
  }
  const following = page.getByRole("tab", { name: "Following" });
  await following.click();
  expect(await headerStyle()).toEqual(reference);
  await page.getByRole("tab", { name: "For You" }).click();
  await page.screenshot({ path: testInfo.outputPath("for-you-header.png") });
  // Give the feed room to scroll even when the fixture contains a single post.
  await page.locator("main.page").evaluate(element => {
    const spacer = document.createElement("div");
    spacer.style.height = "1200px";
    element.appendChild(spacer);
    element.scrollTop = 500;
  });
  await expect.poll(() => page.locator("main.page").evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await headerStyle()).toEqual(reference);
});

test("model profile uses the same header and keeps it visible when scrolling", async ({ page }) => {
  await installFullscreenMocks(page);
  await page.goto("/model/models_hub");
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  const header = page.locator(".gpoint-app-header:visible");
  await expect(header).toHaveCount(1);
  await expect(header).toHaveCSS("background-color", "rgb(5, 6, 7)");
  await expect(header).toHaveCSS("background-image", "none");
  const main = page.locator("main.page");
  await main.evaluate(el => { el.scrollTop = 500; });
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(async () => Math.round((await header.boundingBox())!.y)).toBe(24);
});

test("desktop Mini App uses the shared header background", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMiniAppBrowserMocks(page);
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Primary navigation" });
  const header = page.locator(".gpoint-app-header:visible");
  await expect(header).toHaveCSS("background-color", "rgb(5, 6, 7)");
  await expect(header).toHaveCSS("background-image", "none");
  await nav.getByRole("button", { name: "Explore" }).click();
  await expect(header).toHaveCSS("background-color", "rgb(5, 6, 7)");
  await expect(header).toHaveCSS("background-image", "none");
});

test("logo returns the Telegram feed to the top without reloading it", async ({ page }) => {
  await installFullscreenMocks(page);
  await page.goto("/");
  const main = page.locator("main.page");
  const logo = page.getByRole("button", { name: "GPoint home" });
  await expect(page.getByRole("tab", { name: "For You" })).toBeVisible();
  await main.evaluate(element => {
    const spacer = document.createElement("div");
    spacer.style.height = "1600px";
    element.appendChild(spacer);
    element.scrollTop = 500;
    (window as Window & { feedTestMarker?: boolean }).feedTestMarker = true;
  });
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
  await logo.click();
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBe(0);
  expect(await page.evaluate(() => (window as Window & { feedTestMarker?: boolean }).feedTestMarker)).toBe(true);
  await page.getByRole("tab", { name: "Following" }).click();
  await logo.click();
  await expect(page.getByRole("tab", { name: "For You" })).toHaveAttribute("aria-selected", "true");
});

test("logo returns the desktop document to the top with reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await installMiniAppBrowserMocks(page);
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "For You" })).toBeVisible();
  await page.locator("main.page").evaluate(element => {
    const spacer = document.createElement("div");
    spacer.style.height = "1800px";
    element.appendChild(spacer);
    window.scrollTo(0, 500);
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  await page.getByRole("button", { name: "GPoint home" }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});
