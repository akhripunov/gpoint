import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("GPoint profile links fit mobile widths and open in Telegram", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page, { appLanguage: "en" });
  await page.goto("/");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  const support = page.getByRole("link", { name: /Support.*We’re here to help/ });
  const news = page.getByRole("link", { name: /News & Updates.*Stay up to date/ });
  await expect(support).toHaveAttribute("href", "https://t.me/gpointhelpbot");
  await expect(news).toHaveAttribute("href", "https://t.me/gpointnews");
  await expect(page.getByText("GPOINT", { exact: true })).toBeVisible();

  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await news.scrollIntoViewIfNeeded();
    for (const link of [support, news]) {
      const box = await link.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  }

  if (process.env.GPOINT_PROFILE_MENU_SCREENSHOT_DIR) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".profile-space-block").first().evaluate(element => {
      const scroller = element.closest("main")!;
      scroller.scrollTop += element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12;
    });
    const dir = process.env.GPOINT_PROFILE_MENU_SCREENSHOT_DIR;
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, "gpoint-profile-menu-390.png") });
  }

  await page.evaluate(() => {
    const w = window as any;
    w.__profileLinks = [];
    w.Telegram.WebApp.openTelegramLink = (url: string) => w.__profileLinks.push(url);
  });
  await support.click();
  await news.click();
  expect(await page.evaluate(() => (window as any).__profileLinks)).toEqual([
    "https://t.me/gpointhelpbot", "https://t.me/gpointnews",
  ]);
  expect(errors).toEqual([]);
});

test("GPoint profile menu uses Russian translations", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { appLanguage: "ru" });
  await page.goto("/");
  await page.getByRole("button", { name: /Профиль|Profile/ }).click();
  await expect(page.getByRole("link", { name: /Поддержка.*Мы готовы помочь/ })).toHaveAttribute("href", "https://t.me/gpointhelpbot");
  await expect(page.getByRole("link", { name: /Новости и обновления.*Будьте в курсе новостей/ })).toHaveAttribute("href", "https://t.me/gpointnews");
});
