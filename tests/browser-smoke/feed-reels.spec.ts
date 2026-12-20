import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("a published Reel plays in the main feed and uses Reel preferences", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const creator = { id: "creator", slug: "fixture", displayName: "Fixture", avatarUrl: null };
  const cors = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" };
  await page.route("http://127.0.0.1:5399/feed/for-you", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
      return;
    }
    await route.fulfill({ headers: cors, json: { items: [
      { id: "reel", isReel: true, type: "VIDEO", caption: "Published video", creator,
        media: [{ id: "video", kind: "VIDEO", readUrl: "/media/assets/fixture-reel" }] },
      { id: "photo", isReel: false, type: "IMAGE", caption: "Published photo", creator,
        media: [{ id: "photo", kind: "IMAGE", readUrl: "/media/assets/fixture-post-01" }] },
    ], nextCursor: null } });
  });
  await page.route("http://127.0.0.1:5389/media/assets/fixture-reel", route =>
    route.fulfill({ contentType: "video/webm", path: "tests/browser-smoke/fixtures/profile-preview.webm" }));
  await page.route("http://127.0.0.1:5399/feed/reel/comments", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
    } else await route.fulfill({ headers: cors, json: { items: [], nextCursor: null } });
  });
  const preferences: unknown[] = [];
  await page.route("http://127.0.0.1:5399/preferences", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "POST,OPTIONS", "access-control-allow-headers": "authorization,content-type" } });
      return;
    }
    preferences.push(route.request().postDataJSON());
    await route.fulfill({ headers: cors, json: { saved: true } });
  });
  await page.goto("/");
  const cards = page.locator(".post-card-v2");
  await expect(cards).toHaveCount(2);
  const video = cards.first().locator("video");
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => ({ muted: v.muted, inline: v.playsInline, paused: v.paused })))
    .toEqual({ muted: true, inline: true, paused: false });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  await cards.first().getByRole("button", { name: "Add a comment" }).click();
  const comments = page.getByRole("dialog", { name: "Comments" });
  await expect(comments).toBeVisible();
  await comments.getByRole("button", { name: "Close" }).click();
  await cards.first().getByRole("button", { name: "Post actions" }).click();
  await page.getByRole("menuitem", { name: "Not interested" }).click();
  await expect.poll(() => preferences).toContainEqual({ preferenceType: "NOT_INTERESTED", entityType: "REEL", entityId: "reel" });
  expect(errors).toEqual([]);
});

test("standalone Reels use a portrait frame without cropping in the Mini App feed", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const creator = { id: "creator", slug: "fixture", displayName: "Fixture", avatarUrl: null };
  const cors = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" };
  await page.route("http://127.0.0.1:5399/feed/for-you", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
    return route.fulfill({ headers: cors, json: { items: [
      { id: "reel", isReel: true, type: "VIDEO", creator, media: [{ id: "video", kind: "VIDEO", readUrl: "/media/assets/fixture-reel" }] },
      { id: "photo", isReel: false, type: "IMAGE", creator, media: [{ id: "photo", kind: "IMAGE", readUrl: "/media/assets/fixture-post-01" }] },
    ], nextCursor: null } });
  });
  await page.route("http://127.0.0.1:5389/media/assets/fixture-reel", route =>
    route.fulfill({ contentType: "video/webm", path: "tests/browser-smoke/fixtures/profile-preview.webm" }));
  await page.goto("/");
  const video = page.locator(".feed .post-card-reel video");
  await expect(video).toBeVisible();
  await expect(video).toHaveCSS("object-fit", "contain");
  const box = await video.boundingBox();
  expect(box!.width / box!.height).toBeCloseTo(9 / 16, 2);
  const photo = page.locator(".feed .post-card:not(:has(.post-card-reel)) .post-media img").first();
  await expect(photo).toHaveCSS("aspect-ratio", "350 / 438");
});

test("dedicated Mini App Reels keep a portrait frame", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const creator = { id: "creator", slug: "fixture", displayName: "Fixture", avatarUrl: null };
  const cors = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" };
  await page.route("http://127.0.0.1:5399/reels", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
    return route.fulfill({ headers: cors, json: { items: [{ id: "reel", creator, caption: "Reel", media: [{ id: "video", kind: "VIDEO", readUrl: "/media/assets/fixture-reel" }] }], nextCursor: null } });
  });
  await page.route("http://127.0.0.1:5389/media/assets/fixture-reel", route =>
    route.fulfill({ contentType: "video/webm", path: "tests/browser-smoke/fixtures/profile-preview.webm" }));
  await page.goto("/");
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  const frame = page.locator(".reel-card").first();
  await expect(frame).toBeVisible();
  const box = await frame.boundingBox();
  expect(box!.width / box!.height).toBeCloseTo(9 / 16, 2);
  await expect(frame.locator("video")).toHaveCSS("object-fit", "contain");
});
