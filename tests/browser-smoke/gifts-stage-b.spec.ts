import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("closed pilot offers only the selected one-Star gift", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const headers = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,OPTIONS" };
  await page.route("http://127.0.0.1:5399/messages/state", route => route.fulfill({ headers, json: { enabled: true, giftTestEnabled: true, chatHistory: true, onboardingCompleted: true, disclosureRequired: false, ageAssuranceRequired: false } }));
  let order: unknown;
  await page.route("http://127.0.0.1:5399/gifts/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === "/gifts/catalog") return route.fulfill({ headers, json: { environment: "PRODUCTION", maxStars: 10000, stepStars: 5, items: [{ id: "pilot", iconId: "pilot", name: "Test gift", amountStars: 1, available: true, sortOrder: 1, priceVersion: "pilot-v1" }] } });
    if (path === "/gifts/orders") {
      order = route.request().postDataJSON();
      return route.fulfill({ headers, json: { id: "pilot-order", paymentId: "pilot-payment", giftId: "pilot", giftName: "Test gift", amountStars: 1, status: "PENDING", deliveryStatus: "PENDING", invoiceUrl: "https://t.me/$test", createdAt: "2026-10-02T10:00:30.000Z", environment: "PRODUCTION" } });
    }
    return route.fallback();
  });
  await page.goto("/messages/models_hub");
  await page.evaluate(() => { (window as any).Telegram.WebApp.openInvoice = () => {}; });
  await page.getByRole("button", { name: "Send a gift" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("button", { name: /Test gift/ })).toHaveAttribute("aria-pressed", "true");
  await expect(drawer.getByRole("textbox", { name: "Custom amount in Stars" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Send gift · 1 Stars" }).click();
  await expect.poll(() => (order as { giftId?: string } | undefined)?.giftId).toBe("pilot");
});

test("test-only gift flow preserves draft and restores confirmed and refunded events", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { existingHistory: true });
  let status = "PENDING";
  let created = 0;
  await page.route("http://127.0.0.1:5399/messages/state", async route => {
    await route.fulfill({ headers: { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" },
      json: { enabled: true, giftTestEnabled: true, chatHistory: true, onboardingCompleted: true, disclosureRequired: false, ageAssuranceRequired: false } });
  });
  // The API and Telegram bridge here are local browser fixtures.
  await page.route("http://127.0.0.1:5399/gifts/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const headers = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    let json: unknown;
    if (path === "/gifts/catalog") json = { environment: "TEST", maxStars: 10000, stepStars: 5, items: [
      ...[["heart", "Heart", 50], ["rose", "Rose", 100], ["teddy", "Teddy", 500], ["diamond", "Diamond", 1000], ["custom", "Custom amount", null]].map(([id, name, amountStars], index) =>
        ({ id, iconId: id, name, amountStars, available: true, sortOrder: index + 1, priceVersion: "v1" })),
    ] };
    else if (path === "/gifts/orders") {
      created++;
      const body = route.request().postDataJSON();
      expect(body.giftId).toBe("custom");
      expect(body.customAmount).toBe(75);
      json = { id: "order-test", paymentId: "payment-test", giftId: "custom", giftName: "Custom amount", amountStars: 75, status, deliveryStatus: "PENDING", invoiceUrl: "https://t.me/$test", createdAt: "2026-10-02T10:00:30.000Z", environment: "TEST" };
    } else if (path.startsWith("/gifts/orders/")) {
      json = { id: "order-test", paymentId: "payment-test", giftId: "custom", giftName: "Custom amount", amountStars: 75, status, deliveryStatus: status === "REFUNDED" ? "REFUNDED" : status === "PAID" ? "DELIVERED" : "PENDING", invoiceUrl: "https://t.me/$test", createdAt: "2026-10-02T10:00:30.000Z", environment: "TEST" };
    } else if (path === "/gifts/events") json = { items: status === "PAID" || status === "REFUNDED" ? [{ id: "order-test", giftId: "custom", giftName: "Custom amount", amountStars: 75, occurredAt: "2026-10-02T10:00:30.000Z", status: status === "REFUNDED" ? "refunded" : "confirmed" }] : [], nextCursor: null };
    else return route.fallback();
    await route.fulfill({ json, headers });
  });
  await page.goto("/messages/models_hub");
  await page.evaluate(() => { (window as any).Telegram.WebApp.openInvoice = (_url: string, callback: (status: string) => void) => callback("paid"); });
  const composer = page.getByRole("textbox", { name: "Message" });
  await expect(composer).toBeVisible();
  await composer.fill("Preserved draft");
  await page.getByRole("button", { name: "Send a gift" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("button", { name: /Rose/ })).toBeVisible();
  const dir = process.env.GPOINT_GIFTS_SCREENSHOT_DIR ?? "/private/tmp/gpoint-gifts-stage-b-previews";
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, "test-fixture-catalog.png") });
  const custom = drawer.getByRole("textbox", { name: "Custom amount in Stars" });
  await custom.fill("75");
  await custom.focus();
  await page.screenshot({ path: join(dir, "test-fixture-custom-focus.png") });
  await page.setViewportSize({ width: 390, height: 510 });
  await expect(drawer.getByRole("button", { name: "Close" })).toBeVisible();
  await page.screenshot({ path: join(dir, "test-fixture-catalog-short-viewport.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await drawer.getByRole("button", { name: "Send gift · 75 Stars" }).click();
  await expect(drawer.getByText("Checking payment confirmation…")).toBeVisible();
  expect(created).toBe(1);
  status = "PAID";
  await expect(drawer.getByText("Gift confirmed · test payment")).toBeVisible();
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(composer).toHaveValue("Preserved draft");
  // Reload obtains the event from the server fixture, independent of the invoice callback.
  await page.reload();
  const card = page.getByRole("article", { name: /Custom amount gift, 75 Stars, Confirmed/ });
  await expect(card).toBeVisible();
  await page.screenshot({ path: join(dir, "test-fixture-confirmed-gift.png") });
  status = "REFUNDED";
  await page.reload();
  await expect(page.getByRole("article", { name: /Custom amount gift, 75 Stars, Refunded/ })).toBeVisible();
  await page.screenshot({ path: join(dir, "test-fixture-refunded-gift.png") });
});

test("test-only creator Tips shows ledger totals, received gifts and refunds", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const creator = { id: "test-owner", displayName: "Maya", slug: "maya", status: "APPROVED" };
    const data: Record<string, unknown> = {
      "/creator/me": { creator, creatorRegistered: true, vip: null },
      "/creator/me/dashboard": { creator, channel: null, stats: null, importedPosts: [] },
      "/creator/me/telegram-channel": { id: "test-channel", title: "Maya", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false },
      "/creator/me/analytics": { followers: 0, profileViews: 0, activeChats: 0 },
      "/creator/me/earnings": { creatorId: creator.id, screenStatus: "ready", accounting: { status: "unavailable", unit: "XTR", thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: "not_active" }, payments: { status: "disabled", unit: "XTR" }, sources: { conversations: "coming_soon", paidContent: "coming_soon", tips: "coming_soon", referrals: "coming_soon" }, testTips: { thisMonthStars: 80, lifetimeStars: 80, recent: [] } },
    };
    return path in data ? route.fulfill({ json: data[path] }) : route.fallback();
  });
  await page.route("http://127.0.0.1:5399/gifts/creator-tips*", route => route.fulfill({ json: {
    environment: "TEST", thisMonthStars: 80, lifetimeStars: 80, withdrawableStars: null, giftsReceived: 1,
    uniqueSupporters: 1, averageGiftValue: 100, received: [{ id: "test-gift", giftId: "rose", giftName: "Rose", amountStars: 100, creatorStars: 80, occurredAt: "2026-10-02T10:00:30.000Z", status: "DELIVERED" }],
    items: [{ id: "test-credit", operation: "CREDIT", amountStars: 80, occurredAt: "2026-10-02T10:00:30.000Z" }], nextCursor: null,
  } }));
  await page.goto("/creator/dashboard");
  await page.getByRole("tab", { name: "Earnings", exact: true }).click();
  await page.getByRole("button", { name: "Tips, open earnings details" }).click();
  await expect(page.getByText("Test accounting · unavailable for withdrawal")).toBeVisible();
  await expect(page.getByText(/Rose ·/)).toBeVisible();
  await expect(page.getByText(/80 earned/)).toBeVisible();
  const dir = process.env.GPOINT_GIFTS_SCREENSHOT_DIR ?? "/private/tmp/gpoint-gifts-stage-b-previews";
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, "test-fixture-creator-tips.png"), fullPage: true });
});
