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

for (const viewport of [{ width: 320, height: 700 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
test.describe(`Mini App layout ${viewport.width}`, () => {
test.use({ viewport });
test("Mini App Reels use the same media dimensions as the feed", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const creator = { id: "creator", slug: "fixture", displayName: "Fixture", avatarUrl: null };
  const cors = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" };
  const video = { id: "video", kind: "VIDEO", readUrl: "/media/assets/fixture-reel" };
  await page.route("http://127.0.0.1:5399/feed/for-you", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
    return route.fulfill({ headers: cors, json: { items: [{ id: "reel", isReel: true, type: "VIDEO", creator, media: [video] }], nextCursor: null } });
  });
  await page.route("http://127.0.0.1:5399/reels", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
    return route.fulfill({ headers: cors, json: { items: [{ id: "reel", creator, caption: "Reel", media: [video] }], nextCursor: null } });
  });
  await page.route("http://127.0.0.1:5389/media/assets/fixture-reel", route =>
    route.fulfill({ contentType: "video/webm", path: "tests/browser-smoke/fixtures/profile-preview.webm" }));
  await page.goto("/");
  const feedVideo = page.locator(".feed .post-media video").first();
  await expect(feedVideo).toBeVisible();
  const feedBox = await feedVideo.boundingBox();
  await page.getByRole("button", { name: "Reels", exact: true }).click();
  const reelVideo = page.locator(".reels .reel-visual video").first();
  await expect(reelVideo).toBeVisible();
  const reelBox = await reelVideo.boundingBox();
  expect(reelBox!.width).toBeCloseTo(feedBox!.width, 0);
  expect(reelBox!.height).toBeCloseTo(feedBox!.height, 0);
  await expect(reelVideo).toHaveCSS("object-fit", "cover");
});
});
}
