import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("Paid content shows unavailable statistics and returns to Earnings", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const creator = { id: "synthetic-owner-creator", displayName: "Maya", slug: "maya", status: "APPROVED" };
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const responses: Record<string, unknown> = {
      "/creator/me": { creator, creatorRegistered: true, vip: null },
      "/creator/me/dashboard": { creator, channel: null, stats: null, importedPosts: [] },
      "/creator/me/telegram-channel": { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false },
      "/creator/me/analytics": { followers: 0, profileViews: 0, activeChats: 0 },
      "/creator/me/earnings": { creatorId: creator.id, screenStatus: "ready", accounting: { status: "unavailable", unit: "XTR", thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: "not_active" }, payments: { status: "disabled", unit: "XTR" }, sources: { conversations: "coming_soon", paidContent: "coming_soon", tips: "coming_soon", referrals: "coming_soon" } },
    };
    return path in responses ? route.fulfill({ json: responses[path] }) : route.fallback();
  });
  const paymentRequests: string[] = [];
  page.on("request", request => {
    if (/\/(?:gifts|telegram-stars|payments|invoices)(?:\/|\?|$)/i.test(request.url())) paymentRequests.push(request.url());
  });
  const dir = process.env.PAID_CONTENT_SCREENSHOT_DIR ?? "/private/tmp/gpoint-paid-content-stage-a-previews";
  await mkdir(dir, { recursive: true });
  await page.goto("/creator/dashboard");
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await dashboard.getByRole("tab", { name: "Earnings", exact: true }).click();
  const earnings = page.getByRole("region", { name: "Creator earnings" });
  await expect(earnings).toBeVisible();
  await expect(earnings.getByRole("button", { name: "Withdraw funds" })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(dir, "earnings-390x844.png") });
  await earnings.getByRole("button", { name: "Paid content, open earnings details" }).click();
  const detail = page.getByRole("region", { name: "Paid content earnings details" });
  await expect(detail.getByRole("heading", { name: "Paid content", exact: true })).toBeVisible();
  await expect(detail.getByText("Sell exclusive photos and videos to your audience. You earn 80% of eligible content sales, while GPoint retains a 20% platform fee.", { exact: true })).toBeVisible();
  await expect(detail.getByText("Coming soon", { exact: true })).toHaveCount(0);
  await expect(detail.locator(".creator-conversation-metric strong")).toHaveText(["—", "—", "—", "80%"]);
  await expect(detail.locator(".creator-conversation-metric .is-accent")).toHaveText("80%");
  await expect(detail.locator(".creator-conversation-metric .creator-conversation-stars")).toHaveCount(1);
  await expect(detail.getByText("No content sales yet")).toBeVisible();
  await expect(detail.getByText("No earnings history yet")).toBeVisible();
  await expect(dashboard.getByRole("tab", { name: "Earnings", exact: true })).toHaveAttribute("aria-selected", "true");
  const url = page.url();
  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(dir, `paid-content-${width}x${height}.png`) });
    const history = detail.getByText("No earnings history yet");
    await history.evaluate(el => el.scrollIntoView({ block: "center" }));
    const historyBox = await history.boundingBox();
    const navBox = await page.getByRole("navigation", { name: "Primary navigation" }).boundingBox();
    expect(historyBox!.y + historyBox!.height).toBeLessThanOrEqual(navBox!.y);
    if (width === 390) await page.screenshot({ path: join(dir, "paid-content-history-390x844.png") });
  }
  await detail.getByRole("button", { name: "Back to revenue sources" }).click();
  await expect(earnings).toBeVisible();
  for (const name of ["Conversations", "Tips", "Referrals"]) {
    await earnings.getByRole("button", { name: `${name}, open earnings details` }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Back to revenue sources" }).click();
    await expect(earnings).toBeVisible();
  }
  expect(page.url()).toBe(url);
  expect(paymentRequests).toEqual([]);
});
