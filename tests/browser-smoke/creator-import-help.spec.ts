import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

const englishText = "GPoint automatically selects and reviews posts from your Telegram channel. Only eligible photos and videos are imported. External links, mentions and promotional calls to action are removed. Telegram video notes and text-only posts are not imported. Publication mode determines where your content appears.";
const russianText = "GPoint автоматически отбирает и проверяет публикации из вашего Telegram-канала. Импортируются только подходящие фото и видео. Внешние ссылки, упоминания и рекламные призывы удаляются. Telegram-кружки и публикации без фото или видео не импортируются. Режим публикации определяет, где будет отображаться контент.";

test("Telegram import help fits the screen and dismisses without changing import settings", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const { errors } = await installMiniAppBrowserMocks(page, { appLanguage: "en" });
  const creator = { id: "help-creator", displayName: "Maya", slug: "maya", status: "APPROVED" };
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const data = path === "/creator/me" ? { creator, creatorRegistered: true }
      : path === "/creator/me/telegram-channel" ? { id: "help-channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false }
      : path === "/creator/me/dashboard" ? { creator, importedPosts: [], stats: {} }
      : path === "/creator/me/analytics" ? {} : null;
    if (data === null) return route.fallback();
    await route.fulfill({ json: data });
  });
  await page.goto("/creator/dashboard");
  const card = page.locator(".creator-dashboard-import-card");
  const trigger = card.getByRole("button", { name: "About Telegram import" });
  const popup = page.getByRole("dialog", { name: "About Telegram import" });
  await expect(trigger).toBeVisible();
  for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 393, height: 852 }, { width: 430, height: 932 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    await trigger.scrollIntoViewIfNeeded();
    const height = await card.evaluate(el => el.getBoundingClientRect().height);
    await trigger.click();
    await expect(popup).toBeVisible();
    await expect(popup.getByText(englishText, { exact: true })).toBeVisible();
    expect(await card.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
    const box = await popup.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    if (viewport.width === 360 || viewport.width === 1280) await page.screenshot({ path: testInfo.outputPath(`import-help-${viewport.width}.png`) });
    await popup.getByRole("button", { name: "Close" }).click();
    await expect(popup).toBeHidden();
  }
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await trigger.click();
  await page.locator(".creator-dashboard-tabs").click({ position: { x: 2, y: 2 } });
  await expect(popup).toBeHidden();
  await card.getByRole("combobox", { name: "Publication mode" }).click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("Telegram import help follows the application language", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { appLanguage: "ru" });
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const creator = { id: "help-creator", displayName: "Maya", slug: "maya", status: "APPROVED" };
    const data = path === "/creator/me" ? { creator, creatorRegistered: true }
      : path === "/creator/me/telegram-channel" ? { id: "help-channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false }
      : path === "/creator/me/dashboard" ? { creator, importedPosts: [], stats: {} }
      : path === "/creator/me/analytics" ? {} : null;
    if (data === null) return route.fallback();
    await route.fulfill({ json: data });
  });
  await page.route("http://127.0.0.1:5399/me/language", route => route.fulfill({ json: { appLanguage: "en" } }));
  await page.goto("/creator/dashboard");
  await page.getByRole("button", { name: "Об импорте из Telegram" }).click();
  await expect(page.getByText(russianText, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("navigation", { name: "Основная навигация" }).getByRole("button", { name: "Профиль" }).click();
  await page.getByText("Язык приложения", { exact: true }).click();
  await page.getByRole("button", { name: "English", exact: true }).click();
  await page.getByRole("tab", { name: "Creator Dashboard" }).click();
  await page.getByRole("button", { name: "About Telegram import" }).click();
  await expect(page.getByText(englishText, { exact: true })).toBeVisible();
});
