import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

test("Creator Dashboard Overview removes AI Assistant card and retains existing controls", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const creator = { id: "fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };

  await page.route("http://127.0.0.1:5399/creator/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    if (path === "/creator/me") data = { creator, creatorRegistered: true, vip: null };
    else if (path === "/creator/me/dashboard") data = {
      creator,
      channel: { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false },
      stats: { importedPostCount: 0, publishedCount: 0, pendingCount: 0, failedCount: 0, followersCount: 124 },
      importedPosts: [],
    };
    else if (path === "/creator/me/telegram-channel") data = {
      id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", avatarUrl: "/media/assets/fixture-avatar", publicationMode: "MINI_APP_AND_WEB", importPaused: false,
    };
    else if (path === "/creator/me/analytics") data = { followers: 124, profileViews: 560, activeChats: 38 };
    else { await route.fallback(); return; }
    await route.fulfill({ json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await expect(dashboard).toBeVisible();
  const channelAvatar = dashboard.locator(".creator-dashboard-profile-image");
  await expect(channelAvatar).toHaveAttribute("src", /\/media\/assets\/fixture-avatar$/);
  await expect.poll(() => channelAvatar.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(dashboard.locator(".creator-dashboard-profile-fallback")).toHaveCount(0);
  await expect(dashboard.locator(".dashboard-heading")).toHaveCount(0);
  await expect(dashboard.getByText("CREATOR TOOLS", { exact: true })).toHaveCount(0);
  await expect(dashboard.getByText("Manage your audience, earnings, AI and content.", { exact: true })).toHaveCount(0);
  const switchBottom = await page.locator(".gpoint-profile-mode-switch").evaluate((element) => element.getBoundingClientRect().bottom);
  const tabsTop = await dashboard.locator(".creator-dashboard-tabs").evaluate((element) => element.getBoundingClientRect().top);
  expect(tabsTop - switchBottom).toBeCloseTo(14, 0);
  for (const width of [360, 390, 393, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const responsiveGap = await page.locator(".gpoint-profile-mode-switch").evaluate((element) => {
      const tabs = document.querySelector(".creator-dashboard-tabs")!;
      return tabs.getBoundingClientRect().top - element.getBoundingClientRect().bottom;
    });
    expect(responsiveGap).toBeCloseTo(14, 0);
    const metricGap = await dashboard.locator(".creator-dashboard-metric-grid").evaluate((grid) => {
      const earnings = document.querySelector(".creator-dashboard-earnings-unavailable")!;
      return grid.getBoundingClientRect().top - earnings.getBoundingClientRect().bottom;
    });
    expect(metricGap).toBeCloseTo(12, 0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("tab", { name: "My AI", exact: true })).toBeVisible();
  await expect(dashboard.getByRole("region", { name: "Creator analytics overview" })).toBeVisible();
  await expect(dashboard.locator(".creator-dashboard-import-card")).toBeVisible();
  await expect(dashboard.getByRole("switch", { name: "Telegram import" })).toBeChecked();
  await expect(dashboard.locator(".creator-dashboard-ai-card")).toHaveCount(0);
  await expect(dashboard.getByText("AI Assistant", { exact: true })).toHaveCount(0);
  await expect(dashboard.getByRole("switch", { name: /AI Assistant/ })).toHaveCount(0);
  await page.screenshot({ path: "test-results/browser-smoke/creator-dashboard-overview-without-ai-assistant-390.png" });
  const profileModes = page.getByRole("tablist", { name: "Profile mode" });
  const profileNavigation = page.getByRole("button", { name: "Profile", exact: true });
  for (let index = 0; index < 3; index += 1) {
    await profileNavigation.click();
    await expect(page.getByText("MY PROFILE", { exact: true }).last()).toBeVisible();
    await expect(profileModes.getByRole("tab", { name: "My Profile" })).toHaveAttribute("aria-selected", "true");
    await profileNavigation.click();
    await expect(dashboard).toBeVisible();
    await expect(profileModes.getByRole("tab", { name: "Creator Dashboard" })).toHaveAttribute("aria-selected", "true");
  }
  for (const section of ["For You", "Reels", "Messages", "Explore"]) {
    await page.getByRole("button", { name: section, exact: true }).click();
    await profileNavigation.click();
    await expect(page.getByText("MY PROFILE", { exact: true }).last()).toBeVisible();
    await expect(profileModes.getByRole("tab", { name: "My Profile" })).toHaveAttribute("aria-selected", "true");
  }
  expect(errors).toEqual([]);
});

test("Profile remains in My Profile when the creator has no connected Telegram channel", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  const creator = { id: "disconnected-fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  await page.route("http://127.0.0.1:5399/creator/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/creator/me") {
      await route.fulfill({ json: { creator, creatorRegistered: false, vip: null } });
    } else if (path === "/creator/me/telegram-channel") {
      await route.fulfill({ json: { id: "disconnected-channel", title: "Maya Channel", status: "DISCONNECTED" } });
    } else {
      await route.fulfill({ status: 404, json: { message: "Not available" } });
    }
  });

  await page.goto("/");
  const profileNavigation = page.getByRole("button", { name: "Profile", exact: true });
  await profileNavigation.click();
  await expect(page.getByText("MY PROFILE", { exact: true }).last()).toBeVisible();
  await expect(page.locator(".gpoint-profile-mode-switch")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Become a creator/ })).toBeVisible();
  await profileNavigation.click();
  await expect(page.getByText("MY PROFILE", { exact: true }).last()).toBeVisible();
  await expect(page.getByRole("region", { name: "Creator Dashboard" })).toHaveCount(0);
});

test("Creator Messages renders synthetic history, follows shared viewport and hides revoked access", async ({ page }) => {
  test.setTimeout(45_000);
  await installMiniAppBrowserMocks(page);
  const screenshotDir = process.env.CREATOR_MESSAGES_SCREENSHOT_DIR ?? "test-results/browser-smoke";
  await mkdir(screenshotDir, { recursive: true });
  const creator = { id: "fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  const subscriberId = "synthetic-subscriber";
  const sessionId = "d66a9fe2-8038-4dcf-90c6-e9c4c6c11f23";
  const olderSessionId = "e64d8760-cd41-47b2-94d0-f402d160f3d9";
  let denied = false;
  let closed = true;
  let historyRequests = 0;
  let olderRequests = 0;
  const entry = { id: sessionId, subscriberId, subscriberName: "Synthetic subscriber", lastMessagePreview: "Synthetic response", lastMessageRole: "character", lastMessageAt: "2026-12-06T12:00:00Z", sessionCount: 2 };
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let data: unknown;
    let status = 200;
    if (path === "/creator/me") data = { creator, creatorRegistered: true, vip: null };
    else if (path === "/creator/me/dashboard") data = { creator, channel: null, stats: null, importedPosts: [] };
    else if (path === "/creator/me/telegram-channel") data = { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false };
    else if (path === "/creator/me/analytics") data = { followers: 0, profileViews: 0, activeChats: 0 };
    else if (path === "/creator/me/messages") {
      if (closed) { status = 404; data = {code:"CREATOR_MESSAGES_NOT_AVAILABLE"}; }
      else if (url.searchParams.get("q")) data = { creator, items: entry.subscriberName.toLowerCase().includes(url.searchParams.get("q")!.toLowerCase()) ? [entry] : [], nextCursor:null };
      else if (url.searchParams.get("cursor") === "older") data = { creator, items: [{ ...entry, id: "older-subscriber-session", subscriberId: "older-synthetic-subscriber", subscriberName: "Older synthetic subscriber", sessionCount: 1 }], nextCursor:null };
      else data = { creator, items:[entry], nextCursor:"older" };
    }
    else if (path === `/creator/me/messages/${subscriberId}/sessions`) data = { items:[{id:sessionId,lastActiveAt:"2026-12-06T12:00:00Z"},{id:olderSessionId,lastActiveAt:"2026-12-05T12:00:00Z"}] };
    else if (path.startsWith(`/creator/me/messages/${subscriberId}/`)) {
      const requestedSessionId = path.split("/").at(-1)!;
      historyRequests++;
      if (denied) { status = 404; data = {code:"CONVERSATION_NOT_FOUND"}; }
      else if (url.searchParams.get("before")) {
        olderRequests++;
        data = {items:[{id:"old",role:"user",text:"Older synthetic history",occurredAt:"2026-12-06T11:00:00Z"}],nextCursor:null};
      } else if (requestedSessionId === olderSessionId) data = {items:[{id:"old-session-m1",role:"user",text:"Older session synthetic question",occurredAt:"2026-12-05T11:59:00Z"},{id:"old-session-m2",role:"assistant",text:"Older session synthetic response",occurredAt:"2026-12-05T12:00:00Z"}],nextCursor:null};
      else data = {items:[{id:"m1",role:"user",text:"Synthetic question",occurredAt:"2026-12-06T11:59:00Z"},{id:"m2",role:"assistant",text:"Synthetic response",occurredAt:"2026-12-06T12:00:00Z"}],nextCursor:"eros-before:m1"};
    } else { await route.fallback(); return; }
    await route.fulfill({ status, headers:{"access-control-allow-origin":"http://127.0.0.1:5389","access-control-allow-credentials":"true"}, json:data });
  });
  await page.goto("/creator/dashboard");
  const dashboard = page.getByRole("region", {name:"Creator Dashboard"});
  await dashboard.getByRole("tab",{name:"Messages",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Creator messages are not available yet"})).toBeVisible();
  expect(historyRequests).toBe(0);
  closed = false;
  await dashboard.getByRole("tab",{name:"Overview",exact:true}).click();
  await dashboard.getByRole("tab",{name:"Messages",exact:true}).click();
  await expect(page.getByRole("button",{name:/Synthetic subscriber/})).toBeVisible();
  expect(historyRequests).toBe(0);
  await page.getByRole("button",{name:"Load more conversations"}).click();
  await expect(page.getByRole("button",{name:/Older synthetic subscriber/})).toBeVisible();
  const search = page.getByRole("searchbox",{name:"Search subscribers"});
  await search.fill("nobody");
  await expect(page.getByText("No conversations yet")).toBeVisible();
  await search.fill("Synthetic");
  await expect(page.getByRole("button",{name:/Synthetic subscriber/})).toBeVisible();
  async function checkLayout(width:number,height:number) {
    await page.setViewportSize({width,height});
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gpoint-viewport-height").trim())).toBe(`${height}px`);
    const bounds = await page.evaluate(() => {
      const panel = document.querySelector(".creator-messages,.creator-conversation")!.getBoundingClientRect();
      const nav = document.querySelector(".gpoint-bottom-nav")!.getBoundingClientRect();
      return { panelTop:panel.top,panelBottom:panel.bottom,panelHeight:panel.height,navTop:nav.top,navBottom:nav.bottom,scrollWidth:document.documentElement.scrollWidth };
    });
    expect(bounds.panelHeight).toBeGreaterThan(0);
    expect(bounds.panelBottom).toBeLessThanOrEqual(bounds.navTop+1);
    expect(bounds.navBottom).toBeLessThanOrEqual(height+1);
    expect(bounds.scrollWidth).toBeLessThanOrEqual(width);
  }
  for(const [w,h] of [[360,800],[390,844],[393,852],[430,932],[390,450]]) await checkLayout(w,h);
  await checkLayout(390,844);
  await page.screenshot({path:join(screenshotDir,"creator-messages-synthetic-390.png")});
  await page.getByRole("button",{name:/Synthetic subscriber/}).click();
  const sessions = page.getByRole("combobox",{name:"Choose text session"});
  await expect(sessions).toBeVisible();
  await expect(page.getByText("Synthetic question",{exact:true})).toBeVisible();
  await expect(page.getByText("Synthetic response",{exact:true})).toBeVisible();
  await sessions.selectOption(olderSessionId);
  await expect(page.getByText("Older session synthetic question",{exact:true})).toBeVisible();
  await sessions.selectOption(sessionId);
  await expect(page.getByText("Synthetic question",{exact:true})).toBeVisible();
  await expect(page.getByRole("textbox",{name:"Message"})).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Send message"})).toHaveCount(0);
  await page.getByRole("button",{name:"Load earlier messages"}).click();
  await expect(page.getByText("Older synthetic history",{exact:true})).toBeVisible();
  expect(olderRequests).toBe(1);
  for(const [w,h] of [[360,800],[390,844],[393,852],[430,932],[390,450]]) await checkLayout(w,h);
  await checkLayout(390,844);
  await page.screenshot({path:join(screenshotDir,"creator-conversation-synthetic-390.png")});
  denied=true;
  await expect(page.getByText("Conversation is no longer available")).toBeVisible({timeout:22_000});
  await expect(page.getByText("Synthetic question",{exact:true})).toHaveCount(0);
  await expect(page.getByText("Older synthetic history",{exact:true})).toHaveCount(0);
  await dashboard.getByRole("tab",{name:"Overview",exact:true}).click();
  expect(await page.evaluate(()=>getComputedStyle(document.body).overflowY)).not.toBe("hidden");
});
