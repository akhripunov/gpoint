import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("Creator Earnings follows the approved gold reference without invented balances", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const screenshotDir = process.env.CREATOR_EARNINGS_SCREENSHOT_DIR ?? "test-results/browser-smoke";
  await mkdir(screenshotDir, { recursive: true });
  const creator = { id: "synthetic-owner-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  await page.route("http://127.0.0.1:5199/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    if (path === "/creator/me") data = { creator, vip: null };
    else if (path === "/creator/me/dashboard") data = { creator, channel: null, stats: null, importedPosts: [] };
    else if (path === "/creator/me/telegram-channel") data = { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", importMode: "AUTO", importPaused: false };
    else if (path === "/creator/me/analytics") data = { followers: 0, profileViews: 0, activeChats: 0 };
    else if (path === "/creator/me/earnings") data = {
      creatorId: creator.id, screenStatus: "ready",
      accounting: { status: "unavailable", unit: "XTR", thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: "not_active" },
      payments: { status: "disabled", unit: "XTR" },
      sources: { conversations: "coming_soon", paidContent: "coming_soon", tips: "coming_soon", referrals: "coming_soon" },
    };
    else { await route.fallback(); return; }
    await route.fulfill({ json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator tools" });
  await expect(page.getByRole("heading", { name: "Creator Dashboard" })).toBeVisible();
  await expect(dashboard.getByRole("tab", { name: "Earnings", exact: true })).toBeVisible();
  await dashboard.getByRole("tab", { name: "Earnings", exact: true }).click();
  await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
  await expect(page.getByText("TOTAL EARNINGS")).toBeVisible();
  await expect(page.getByText("Available for withdrawal")).toBeVisible();
  for (const label of ["Conversations", "Paid content", "Tips", "Referrals"]) await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText("No transactions yet")).toBeVisible();
  await expect(page.getByText(/once monetization is activated/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw funds" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw funds" })).toBeDisabled();
  await expect(page.locator(".creator-earnings-source-total")).toHaveCount(4);
  expect((await page.locator(".creator-earnings-source-total").allTextContents()).map(text => text.trim())).toEqual(["—", "—", "—", "—"]);
  await expect(page.locator(".creator-earnings-total")).toContainText("—");

  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
    await page.screenshot({ path: join(screenshotDir, `creator-earnings-${width}x${height}.png`) });
  }
  await expect(page.getByRole("heading", { name: "Creator Dashboard" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Creator Earnings reports API failures and offers a retry without showing a balance", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let earningsRequests = 0;
  const creator = { id: "synthetic-owner-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  await page.route("http://127.0.0.1:5199/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    let status = 200;
    if (path === "/creator/me") data = { creator, vip: null };
    else if (path === "/creator/me/dashboard") data = { creator, channel: null, stats: null, importedPosts: [] };
    else if (path === "/creator/me/telegram-channel") data = { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", importMode: "AUTO", importPaused: false };
    else if (path === "/creator/me/analytics") data = { followers: 0, profileViews: 0, activeChats: 0 };
    else if (path === "/creator/me/earnings") { earningsRequests++; status = 503; data = { code: "TEMPORARILY_UNAVAILABLE" }; }
    else { await route.fallback(); return; }
    await route.fulfill({ status, json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator tools" });
  await dashboard.getByRole("tab", { name: "Earnings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Earnings are temporarily unavailable" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const attempts = earningsRequests;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => earningsRequests).toBeGreaterThan(attempts);
  await expect(page.getByText("—", { exact: true })).toHaveCount(0);
});
