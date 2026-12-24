import { expect, test } from "@playwright/test";

test("chat opened from a model profile returns to that profile", async ({ page }) => {
  await page.route("https://telegram.org/js/telegram-web-app.js", (route) => route.abort());
  const apiOrigin = new URL(process.env.GPOINT_E2E_API_URL ?? "http://127.0.0.1:3013").origin;
  await page.route((url) => url.pathname.startsWith("/api/") || url.origin === apiOrigin, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, "");
    const responses: Record<string, unknown> = {
      "/auth/browser": { accessToken: "test-token" },
      "/me": { id: "test-user", displayName: "Test User", appLanguage: "en" },
      "/app-age/state": { required: false, selfAttestationAllowed: false },
      "/creators/kristina": { id: "creator-test", slug: "kristina", displayName: "Kristina", tags: [], posts: [], following: false },
      "/messages/state": { enabled: true },
      "/messages/creator/creator-test": { items: [], nextCursor: null },
      "/messages/unread": { items: [], totalUnread: 0 },
    };
    await route.fulfill({
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" },
      json: responses[path] ?? { items: [], posts: [] },
    });
  });
  await page.goto("/model/kristina");
  await page.getByRole("button", { name: "Message Kristina" }).click();
  await expect(page).toHaveURL(/\/messages\/kristina$/);
  const header = page.locator(".chat-header");
  await expect(header.getByText("Kristina", { exact: true })).toBeVisible();
  await expect(header.getByText("@kristina", { exact: true })).toHaveCount(0);
  await expect(header.getByText(/creator may read/i)).toHaveCount(0);
  const profileLink = header.getByRole("link", { name: "View profile: Kristina" });
  await profileLink.locator(".messages-avatar").click();
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_kristina$/);
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/messages\/kristina$/);
  await profileLink.getByText("Kristina").click();
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_kristina$/);
  await page.getByRole("button", { name: "Message Kristina" }).click();
  await expect(page).toHaveURL(/\/messages\/kristina$/);
  await header.getByRole("button", { name: "Back to model profile" }).click();
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_kristina$/);
  await expect(page.getByRole("button", { name: "Message Kristina" })).toBeVisible();
});
