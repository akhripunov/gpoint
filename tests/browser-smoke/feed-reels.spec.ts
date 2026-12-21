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

for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 393, height: 852 }, { width: 430, height: 932 }, { width: 1440, height: 900 }]) {
  test.describe(`Mini App Reels ${viewport.width}`, () => {
    test.use({ viewport });
    test("immersive viewer keeps Feed unchanged and plays the visible reel", async ({ page }) => {
      await installMiniAppBrowserMocks(page);
      const creator = { id: "creator", slug: "fixture", displayName: "Fixture", avatarUrl: null };
      const cors = { "access-control-allow-origin": "http://127.0.0.1:5389", "access-control-allow-credentials": "true" };
      const video = { id: "video", kind: "VIDEO", readUrl: "/media/assets/fixture-reel" };
      let liked = false;
      const likeMethods: string[] = [];
      await page.route("http://127.0.0.1:5399/reels", async route => {
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
        return route.fulfill({ headers: cors, json: { items: [
          { id: "reel-1", creator, caption: "First reel", likedByMe: liked, likesCount: liked ? 4 : 3, commentsCount: 2, media: [video] },
          { id: "reel-2", creator, caption: "Second reel", likesCount: 0, commentsCount: 0, media: [video] },
        ], nextCursor: null } });
      });
      await page.route("http://127.0.0.1:5399/feed/reel-1/like", async route => {
        const method = route.request().method();
        if (method === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "POST,DELETE,OPTIONS", "access-control-allow-headers": "authorization,content-type" } });
        likeMethods.push(method);
        liked = method === "POST";
        return route.fulfill({ headers: cors, json: { likedByMe: liked, likesCount: liked ? 4 : 3 } });
      });
      await page.route("http://127.0.0.1:5389/media/assets/fixture-reel", route =>
        route.fulfill({ contentType: "video/webm", path: "tests/browser-smoke/fixtures/profile-preview.webm" }));
      await page.route("http://127.0.0.1:5399/feed/reel-1/comments", async route => {
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
        return route.fulfill({ headers: cors, json: { items: [], nextCursor: null } });
      });
      await page.route("http://127.0.0.1:5399/feed/for-you", async route => {
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-headers": "authorization,content-type" } });
        return route.fulfill({ headers: cors, json: { items: [{ id: "reel-1", isReel: true, type: "VIDEO", creator, media: [video] }], nextCursor: null } });
      });
      await page.goto("/");
      const feedVideo = page.locator(".feed .post-media video").first();
      await expect(feedVideo).toBeVisible();
      const feedBox = await feedVideo.boundingBox();
      await page.getByRole("button", { name: "Reels", exact: true }).click();
      const viewer = page.locator(".reels-screen .reels");
      const videos = viewer.locator("video");
      await expect(videos).toHaveCount(2);
      await expect.poll(() => videos.first().evaluate((v: HTMLVideoElement) => !v.paused && v.muted && v.playsInline)).toBe(true);
      await expect(viewer.locator(".reel-resume")).toHaveCount(0);
      await expect(videos.first()).toHaveCSS("object-fit", "cover");
      const viewerBox = (await viewer.boundingBox())!;
      const videoBox = (await videos.first().boundingBox())!;
      const navBox = (await page.locator(".reels-screen .gpoint-bottom-nav").boundingBox())!;
      expect(videoBox.height).toBeCloseTo(viewerBox.height, 0);
      expect(viewerBox.y + viewerBox.height).toBeLessThanOrEqual(navBox.y);
      if (viewport.width < 700) expect(videoBox.height).toBeGreaterThan(feedBox!.height);
      else expect(videoBox.height).toBeGreaterThan(600);
      if (process.env.REELS_EVIDENCE && viewport.width === 390) await page.screenshot({path: "/private/tmp/gpoint-reels-viewer-evidence/miniapp-390.png"});
      const actions = viewer.locator(".reel-actions").first();
      await expect(actions.getByRole("button", { name: "Like" })).toBeVisible();
      if (viewport.width === 390) {
        await actions.getByRole("button", { name: "Like" }).click();
        await expect(actions.getByRole("button", { name: "Unlike" })).toHaveText("4");
        await actions.getByRole("button", { name: "Unlike" }).click();
        await expect(actions.getByRole("button", { name: "Like" })).toHaveText("3");
        await expect.poll(() => likeMethods).toEqual(["POST", "DELETE"]);
        await viewer.getByRole("button", { name: "Pause reel" }).first().click();
        await expect(viewer.locator(".reel-resume").first()).toBeVisible();
        await viewer.getByRole("button", { name: "Play reel" }).first().click();
        await expect.poll(() => videos.first().evaluate((v: HTMLVideoElement) => !v.paused)).toBe(true);
        await viewer.getByRole("button", { name: "Unmute" }).first().click();
        await expect(viewer.getByRole("button", { name: "Mute", exact: true }).first()).toBeVisible();
        await viewer.getByRole("button", { name: "Mute", exact: true }).first().click();
      }
      await actions.getByRole("button", { name: "Comments" }).click();
      await expect(page.getByRole("dialog", { name: "Comments" })).toBeVisible();
      await page.getByRole("dialog", { name: "Comments" }).getByRole("button", { name: "Close" }).click();
      await viewer.getByRole("button", { name: "Reel actions" }).first().click();
      await expect(page.getByRole("menuitem", { name: "Not interested" })).toBeVisible();
      await page.keyboard.press("Escape");
      await viewer.evaluate((el: HTMLElement) => el.scrollTo(0, el.clientHeight));
      await expect.poll(() => videos.nth(1).evaluate((v: HTMLVideoElement) => !v.paused)).toBe(true);
      await expect.poll(() => videos.first().evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
    });
  });
}

test('Mini App Reels loads another page before the viewer reaches the end', async ({page}) => {
  await installMiniAppBrowserMocks(page);
  const creator = {id:'creator',slug:'fixture',displayName:'Fixture',avatarUrl:null};
  const media = [{id:'video',kind:'VIDEO',readUrl:'/media/assets/fixture-reel'}];
  const cors = {'access-control-allow-origin':'http://127.0.0.1:5389','access-control-allow-credentials':'true'};
  const cursors: Array<string|null> = [];
  await page.route('http://127.0.0.1:5399/reels*', async route => {
    if(route.request().method()==='OPTIONS') return route.fulfill({status:204,headers:{...cors,'access-control-allow-headers':'authorization,content-type'}});
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    cursors.push(cursor);
    const items = (cursor?['reel-3']:['reel-1','reel-2']).map(id=>({id,creator,media}));
    return route.fulfill({headers:cors,json:{items,nextCursor:cursor?null:'reel-2'}});
  });
  await page.route('http://127.0.0.1:5389/media/assets/fixture-reel', route =>
    route.fulfill({contentType:'video/webm',path:'tests/browser-smoke/fixtures/profile-preview.webm'}));
  await page.goto('/');
  await page.getByRole('button',{name:'Reels',exact:true}).click();
  const viewer=page.locator('.reels-screen .reels');
  await expect(viewer.locator('video').first()).toBeVisible();
  await viewer.evaluate((el:HTMLElement)=>el.scrollTo(0,el.clientHeight));
  await expect(viewer.locator('.reel-card')).toHaveCount(3);
  expect(cursors).toEqual([null,'reel-2']);
});
