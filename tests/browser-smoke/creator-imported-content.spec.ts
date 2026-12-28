import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

const screenshotDir = process.env.IMPORTED_CONTENT_SCREENSHOT_DIR ?? "/private/tmp/gpoint-imported-content-v2/screenshots";
const today = new Date().toISOString().slice(0, 10);
const items = [
  { id: "post-new", type: "POST", caption: "A new photo from the Telegram channel", postId: "post-new", status: "PUBLISHED", publishedAt: `${today}T14:35:00.000Z`, telegramUrl: "https://t.me/models_hub/902", media: [{ id: "fixture-image", kind: "IMAGE", readUrl: "/media/assets/fixture-image" }] },
  { id: "reel-new", type: "REEL", caption: "Behind the scenes at the studio", postId: null, reason: "The content check could not reach a safe decision.", status: "REVIEW", publishedAt: `${today}T13:20:00.000Z`, telegramUrl: null, media: [{ id: "fixture-video", kind: "VIDEO", readUrl: "/media/assets/fixture-video" }] },
  { id: "post-hidden", channelStatus: "DISCONNECTED", type: "POST", caption: "An older hidden post", postId: "post-hidden", status: "HIDDEN", publishedAt: "2026-12-09T10:00:00.000Z", telegramUrl: null, media: [] },
  { id: "job-queued", type: "POST", caption: null, postId: null, status: "QUEUED", publishedAt: `${today}T12:00:00.000Z`, telegramUrl: null, media: [] },
  { id: "job-retry", type: "POST", caption: null, postId: null, status: "RETRY", reason: "Daily import budget reached.", nextAttemptAt: `${today}T23:59:00.000Z`, publishedAt: `${today}T11:00:00.000Z`, telegramUrl: null, media: [] },
  { id: "job-skip", type: "POST", caption: null, postId: null, status: "NOT_PUBLISHED", reason: "The publication was not selected by the import rules.", publishedAt: `${today}T10:00:00.000Z`, telegramUrl: null, media: [] },
];
const stats = { totalImported: 4, posts: 3, reels: 1, attention: 2, processing: 2 };

async function openContent(page: Parameters<typeof installMiniAppBrowserMocks>[0]) {
  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await dashboard.getByRole("tab", { name: "Content", exact: true }).click();
  return dashboard;
}

test("Imported Content V2 filters, paginates, hides locally and fits mobile dashboard", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  await mkdir(screenshotDir, { recursive: true });
  let empty = false;
  const hidden = new Set<string>();
  let contentRequests = 0;
  await page.route("http://127.0.0.1:5399/creator/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/creator/me") { await route.fulfill({ json: { creator: { id: "fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" }, creatorRegistered: true, vip: null } }); return; }
    if (url.pathname === "/creator/me/dashboard") { await route.fulfill({ json: { creator: null, channel: null, stats: null, importedPosts: [] } }); return; }
    if (url.pathname === "/creator/me/telegram-channel") { await route.fulfill({ json: { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false } }); return; }
    if (url.pathname === "/creator/me/analytics") { await route.fulfill({ json: { followers: 0, profileViews: 0, activeChats: 0 } }); return; }
    if (url.pathname === "/creator/me/imported-content") {
      contentRequests++;
      const filter = url.searchParams.get("filter");
      const cursor = url.searchParams.get("cursor");
      let result = empty ? [] : filter === "POSTS" ? items.filter(item => item.type === "POST")
        : filter === "REELS" ? items.filter(item => item.type === "REEL")
        : filter === "HIDDEN" ? items.filter(item => item.status === "HIDDEN")
        : filter === "PUBLISHED" ? items.filter(item => item.status === "PUBLISHED")
        : filter === "PROCESSING" ? items.filter(item => ["QUEUED", "RETRY"].includes(item.status))
        : filter === "ATTENTION" ? items.filter(item => item.status === "REVIEW") : items;
      if (cursor === "older") result = [{ id: "post-older", type: "POST", caption: "An older imported channel post", status: "PUBLISHED", publishedAt: "2026-12-08T11:00:00.000Z", telegramUrl: null, media: [] }];
      result = result.map((item) => hidden.has(item.id) ? { ...item, status: "HIDDEN" } : item);
      await route.fulfill({ json: { stats: empty ? { totalImported: 0, posts: 0, reels: 0 } : stats, items: result, nextCursor: !empty && !cursor && filter !== "REELS" ? "older" : null } });
      return;
    }
    if (route.request().method() === "PATCH" && url.pathname === "/creator/me/imported-content/post-new/hide") {
      hidden.add("post-new");
      await route.fulfill({ json: { id: "post-new", status: "HIDDEN" } });
      return;
    }
    await route.fallback();
  });
  await page.route("http://127.0.0.1:5389/media/assets/**", async (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' fill='#49332e'/><circle cx='16' cy='12' r='7' fill='#e8b2a6'/></svg>" }));

  const dashboard = await openContent(page);
  await expect(page.getByRole("heading", { name: "Imported Content" })).toHaveCount(0);
  await expect(page.getByText("Posts and reels imported from Telegram.")).toBeVisible();
  await expect(page.locator(".imported-content-stats").getByRole("button", { name: "Total imported", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".imported-content-filters")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Status" })).toBeVisible();
  await expect(page.getByText("4", { exact: true })).toBeVisible();
  await expect(page.getByText("3", { exact: true })).toBeVisible();
  await expect(page.getByText("1", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Create a post")).toHaveCount(0);
  await expect(page.getByText("Create a Reel")).toHaveCount(0);
  await expect(dashboard.getByRole("tab", { name: "Posts", exact: true })).toHaveCount(0);
  await expect(dashboard.getByRole("tab", { name: "Reels", exact: true })).toHaveCount(0);
  await expect(page.getByText("An older hidden post")).toBeVisible();
  await expect(page.locator(".imported-content-card").filter({ hasText: "An older hidden post" }).getByText("Telegram not connected")).toBeVisible();
  await expect(page.getByText("Hidden", { exact: true }).last()).toBeVisible();
  await expect(page.locator(".imported-content-card").getByText("Queued", { exact: true })).toBeVisible();
  await expect(page.locator(".imported-content-card").getByText("Retry scheduled", { exact: true })).toBeVisible();
  await expect(page.locator(".imported-content-card").getByText("Not published", { exact: true })).toBeVisible();
  await page.screenshot({ path: join(screenshotDir, "imported-content-all-390.png"), fullPage: true });

  await page.locator(".imported-content-stats").getByRole("button", { name: "Posts", exact: true }).click();
  await expect(page.locator(".imported-content-stats").getByRole("button", { name: "Posts", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Behind the scenes at the studio")).toHaveCount(0);
  await expect(page.getByText("4", { exact: true })).toBeVisible();
  await page.screenshot({ path: join(screenshotDir, "imported-content-posts-390.png"), fullPage: true });

  await page.locator(".imported-content-stats").getByRole("button", { name: "Reels", exact: true }).click();
  await expect(page.getByText("Behind the scenes at the studio")).toBeVisible();
  await expect(page.getByText("A new photo from the Telegram channel")).toHaveCount(0);
  await page.screenshot({ path: join(screenshotDir, "imported-content-reels-390.png"), fullPage: true });

  await page.locator(".imported-content-stats").getByRole("button", { name: "Needs attention", exact: true }).click();
  await expect(page.locator(".imported-content-stats").getByRole("button", { name: "Needs attention", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("combobox", { name: "Status" }).click();
  await page.getByRole("option", { name: "Hidden", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Status" })).toContainText("Hidden");
  await expect(page.getByText("An older hidden post")).toBeVisible();
  await expect(page.getByText("A new photo from the Telegram channel")).toHaveCount(0);
  await page.locator(".imported-content-stats").getByRole("button", { name: "Total imported", exact: true }).click();
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible();
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByText("An older imported channel post")).toBeVisible();
  await page.getByRole("button", { name: "Content actions" }).first().click();
  await page.getByRole("menuitem", { name: "Hide from GPoint" }).click();
  await expect.poll(() => contentRequests).toBeGreaterThan(3);
  expect(hidden.has("post-new")).toBe(true);

  empty = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  const emptyDashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await emptyDashboard.getByRole("tab", { name: "Content", exact: true }).click();
  await expect(page.getByText("No imported content yet.")).toBeVisible();
  await expect(page.getByText("0", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: join(screenshotDir, "imported-content-empty-390.png"), fullPage: true });

  empty = false;
  for (const width of [320, 360, 390, 430, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    const root = page.getByRole("region", { name: "Creator Dashboard" });
    await root.getByRole("tab", { name: "Content", exact: true }).click();
    await expect(page.getByText("A new photo from the Telegram channel")).toBeVisible();
    const widths = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
    expect(widths.document).toBeLessThanOrEqual(widths.viewport);
    if (width === 320) await page.screenshot({ path: join(screenshotDir, "imported-content-mobile-320.png"), fullPage: true });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const bounds = await page.evaluate(() => {
      const last = document.querySelector(".imported-content-card:last-of-type")?.getBoundingClientRect();
      const nav = document.querySelector(".gpoint-bottom-nav")?.getBoundingClientRect();
      return { lastBottom: last?.bottom, navTop: nav?.top, navVisible: Boolean(nav && nav.top < window.innerHeight && nav.bottom > 0) };
    });
    expect(bounds.navVisible).toBe(true);
    expect(bounds.lastBottom).toBeLessThanOrEqual(bounds.navTop ?? 0);
    if (width === 320) await page.screenshot({ path: join(screenshotDir, "imported-content-mobile-320-scrolled.png"), fullPage: false });
    if (width === 390) await page.screenshot({ path: join(screenshotDir, "imported-content-mobile-390-scrolled.png"), fullPage: false });
  }
  expect(errors).toEqual([]);
});

test("Imported Content shows an error with retry when the API fails", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let fail = true;
  await page.route("http://127.0.0.1:5399/creator/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/creator/me") { await route.fulfill({ json: { creator: { id: "fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" }, creatorRegistered: true, vip: null } }); return; }
    if (url.pathname === "/creator/me/dashboard") { await route.fulfill({ json: { creator: null, channel: null, stats: null, importedPosts: [] } }); return; }
    if (url.pathname === "/creator/me/telegram-channel") { await route.fulfill({ json: { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false } }); return; }
    if (url.pathname === "/creator/me/analytics") { await route.fulfill({ json: { followers: 0, profileViews: 0, activeChats: 0 } }); return; }
    if (url.pathname === "/creator/me/imported-content") {
      if (fail) { await route.fulfill({ status: 503, json: { message: "unavailable" } }); return; }
      await route.fulfill({ json: { stats: { totalImported: 0, posts: 0, reels: 0 }, items: [], nextCursor: null } });
      return;
    }
    await route.fallback();
  });
  await openContent(page);
  await expect(page.getByText("Content is temporarily unavailable")).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No imported content yet.")).toBeVisible();
});

test("Published thumbnails follow CDN redirects without fetch CORS and request localized captions", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const languages: string[] = [];
  await page.route("http://127.0.0.1:5399/me/language", route => route.fulfill({ json: { appLanguage: "ru" } }));
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/creator/me") return route.fulfill({ json: { creator: { id: "c", displayName: "Maya", slug: "maya", status: "APPROVED" }, creatorRegistered: true } });
    if (url.pathname === "/creator/me/imported-content") {
      const language = route.request().headers()["accept-language"];
      languages.push(language);
      return route.fulfill({ json: { stats: { totalImported: 1, posts: 1, reels: 0 }, items: [
        { ...items[0], caption: language === "ru" ? "Оригинал" : "Original translation" },
      ], nextCursor: null } });
    }
    return route.fallback();
  });
  const cdn = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "image/svg+xml" });
    res.end("<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'><rect width='32' height='32' fill='pink'/></svg>");
  });
  cdn.listen(0, "127.0.0.1");
  await once(cdn, "listening");
  const address = cdn.address();
  if (!address || typeof address === "string") throw new Error("Missing CDN fixture address");
  await page.route("http://127.0.0.1:5389/media/assets/fixture-image", route =>
    route.fulfill({ status: 302, headers: { location: `http://127.0.0.1:${address.port}/photo.svg` } }));
  try {
  await openContent(page);
  await expect(page.getByText("Original translation")).toBeVisible();
  await expect.poll(() => page.locator("img.imported-content-thumb").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(languages[0]).toBe("en");
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Profile" }).click();
  await page.getByRole("button", { name: /Settings/ }).click();
  await page.getByText("App language", { exact: true }).click();
  await page.getByRole("button", { name: "Русский", exact: true }).click();
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await page.getByRole("tab", { name: "Кабинет автора" }).click();
  await page.getByRole("tab", { name: "Контент", exact: true }).click();
  await expect(page.getByText("Оригинал", { exact: true })).toBeVisible();
  expect(languages).toContain("ru");
  } finally { cdn.close(); }
});
