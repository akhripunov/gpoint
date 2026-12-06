import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("Creator Dashboard Overview removes AI Assistant card and retains existing controls", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const creator = { id: "fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };

  await page.route("http://127.0.0.1:5199/creator/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    if (path === "/creator/me") data = { creator, vip: null };
    else if (path === "/creator/me/dashboard") data = {
      creator,
      channel: { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", importMode: "AUTO", importPaused: false },
      stats: { importedPostCount: 0, publishedCount: 0, pendingCount: 0, failedCount: 0, followersCount: 124 },
      importedPosts: [],
    };
    else if (path === "/creator/me/telegram-channel") data = {
      id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", importMode: "AUTO", importPaused: false,
    };
    else if (path === "/creator/me/analytics") data = { followers: 124, profileViews: 560, activeChats: 38 };
    else { await route.fallback(); return; }
    await route.fulfill({ json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator tools" });
  await expect(page.getByRole("heading", { name: "Creator Dashboard" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "My AI", exact: true })).toBeVisible();
  await expect(dashboard.getByRole("region", { name: "Creator analytics overview" })).toBeVisible();
  await expect(dashboard.locator(".creator-dashboard-import-card")).toBeVisible();
  await expect(dashboard.getByRole("switch", { name: "Telegram import" })).toBeChecked();
  await expect(dashboard.locator(".creator-dashboard-ai-card")).toHaveCount(0);
  await expect(dashboard.getByText("AI Assistant", { exact: true })).toHaveCount(0);
  await expect(dashboard.getByRole("switch", { name: /AI Assistant/ })).toHaveCount(0);
  await page.screenshot({ path: "test-results/browser-smoke/creator-dashboard-overview-without-ai-assistant-390.png" });
  expect(errors).toEqual([]);
});
