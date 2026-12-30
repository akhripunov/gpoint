import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

test.beforeEach(async ({ page }, testInfo) => {
  await installMiniAppBrowserMocks(page, {
    appLanguage: testInfo.title.includes("age assurance") ? "ru" : "en",
    ageAssuranceRequired: testInfo.title.includes("age assurance blocks") || testInfo.title.includes("age assurance self-attestation"),
    aiAvailable: !testInfo.title.includes("provider-disabled"),
    pendingReply: testInfo.title.includes("pending send"),
    existingHistory: testInfo.title.includes("existing conversation") || testInfo.title.includes("without consent records"),
  });
});

test("Messages nav replaces Following while feed tabs retain it", async ({ page }) => {
  await page.goto("/messages", { waitUntil: "domcontentloaded" });
  await expect(page.locator('.messages-inbox[aria-label="Messages"]')).toBeVisible();
  const nav = page.locator(".bottom-nav");
  await expect(nav.getByRole("button")).toHaveText(["For You", "Reels", "Messages", "Explore", "Profile"]);
  await expect(page.getByRole("button", { name: /Models Hub/ })).toBeVisible();
  await page.getByRole("button", { name: "For You" }).click();
  await expect(page.getByRole("tab", { name: "Following", exact: true })).toBeVisible();
});

test("creator profile opens its chat immediately and sends without Messages consent records", async ({ page }) => {
  const screenshotDir = process.env.CREATOR_MESSAGES_SCREENSHOT_DIR ?? "test-results/browser-smoke";
  await mkdir(screenshotDir, { recursive: true });
  await page.goto("/model/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  await page.getByRole("button", { name: "Message Models Hub" }).click();
  await expect(page).toHaveURL(/\/messages\/models_hub$/);
  await expect(page.locator(".chat-welcome")).toBeVisible();
  const composer = page.getByRole("textbox", { name: "Message" });
  await expect(composer).toBeVisible();
  await expect(composer).toBeEnabled();
  for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 393, height: 852 }, { width: 430, height: 932 }]) {
    await page.setViewportSize(viewport);
    await expect(composer).toBeVisible();
    const layout = await page.evaluate(() => {
      const shell = document.querySelector(".app-shell.chat-screen")!.getBoundingClientRect();
      const input = document.querySelector(".chat-composer")!.getBoundingClientRect();
      return { shellBottom: shell.bottom, composerBottom: input.bottom, width: document.documentElement.scrollWidth };
    });
    expect(layout.composerBottom).toBeLessThanOrEqual(layout.shellBottom + 1);
    expect(layout.width).toBeLessThanOrEqual(viewport.width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(screenshotDir, "subscriber-messages-grok-synthetic-390.png"), fullPage: true });
  await composer.fill("Hello!");
  await composer.press("Enter");
  await expect(page.getByText("Hello!", { exact: true })).toBeVisible();
  await expect(page.getByText("Thanks for your message.", { exact: true })).toBeVisible();
  await expect(page.locator(".bottom-nav")).toHaveCount(0);
  await page.screenshot({ path: join(screenshotDir, "subscriber-messages-grok-sent-390.png"), fullPage: true });
});

test("Codex connection controls never appear in the Mini App", async ({ page }) => {
  await installMiniAppBrowserMocks(page, { chatHistoryAccepted: true });
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Codex access/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Codex/i })).toHaveCount(0);
});

test("chat avatar and name open the model profile and return to the conversation", async ({ page }) => {
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  const profileLink = page.getByRole("link", { name: "View profile: Models Hub" });
  await expect(profileLink).toBeVisible();
  await profileLink.locator(".messages-avatar").click();
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_models_hub$/);
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
  await expect(page.locator(".bottom-nav")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/messages\/models_hub$/);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await profileLink.getByText("Models Hub").click();
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_models_hub$/);
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Message Models Hub" }).click();
  await expect(page).toHaveURL(/\/messages\/models_hub$/);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await page.locator(".chat-header").getByRole("button", { name: "Back to messages" }).click();
  await expect(page).toHaveURL(/\/messages$/);
});

test("Messages discloses AI and creator access without a per-chat permission prompt", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(`${request.method()} ${new URL(request.url()).pathname}`));
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".chat-welcome")).toBeVisible();
  await expect(page.locator(".chat-header-name")).toHaveText("Models Hub");
  await expect(page.locator(".chat-header-name span, .chat-header-name small")).toHaveCount(0);
  await expect(page.getByText("BEFORE YOUR FIRST MESSAGE")).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /allow creator to view/i })).toHaveCount(0);
  await expect(page.getByText("Previously saved message", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled();
  await expect.poll(() => requests.some((entry) => entry === "POST /messages/consent")).toBe(false);
  await expect.poll(() => requests.some((entry) => entry.startsWith("GET /messages/creator/"))).toBe(true);
  expect(requests.some((entry) => entry.includes("visibility-consent"))).toBe(false);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".chat-welcome")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled();
});

test("existing conversation history loads without consent records", async ({ page }) => {
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Previously saved message", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled();
});

test("pending send polls history without reposting and merges the persisted bubble", async ({ page }) => {
  const sendRequests: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/messages/creator/")) {
      sendRequests.push(request.url());
    }
  });
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill("Accepted once");
  await composer.press("Enter");

  const bubble = page.locator(".chat-bubble.mine").filter({ hasText: "Accepted once" });
  await expect(bubble).toHaveCount(1);
  await expect(bubble.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await page.waitForTimeout(6_000);
  expect(sendRequests).toHaveLength(1);
  await expect(page.getByText(/couldn't confirm delivery/i)).toHaveCount(0);
});

test("age assurance blocks Messages behind the global onboarding gate", async ({ page }) => {
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Продолжить в GPoint" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Мне 18+" })).toBeVisible();
});

test("age assurance self-attestation persists and returns to the requested Messages route", async ({ page }) => {
  await page.goto("/messages", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Продолжить в GPoint" })).toBeVisible();
  await page.getByRole("button", { name: "Мне 18+" }).click();
  await expect(page.locator('.messages-inbox[aria-label="Сообщения"]')).toBeVisible();
  await expect(page).toHaveURL(/\/messages$/);
});

test("provider-disabled chat remains readable and blocks sending without a fake reply", async ({ page }) => {
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("status")).toContainText("Eros Engine is temporarily unavailable");
  const composer = page.getByRole("textbox", { name: "Message" });
  await expect(composer).toBeDisabled();
  await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
  await expect(page.getByText("Thanks for your message.", { exact: true })).toHaveCount(0);
});

test('unread badge persists across refresh and reading one dialogue keeps the other count', async ({page})=>{
  let ownUnread=2;let inboxRequests=0;const reads:string[][]=[];
  const ids=['2396112c-8425-440b-890a-14ebc49e94c2','3c3a4a49-4594-4e08-8daa-5bcbd470803d'];
  await page.route('http://127.0.0.1:5399/messages**',async route=>{
    const path=new URL(route.request().url()).pathname;
    const headers={'access-control-allow-origin':'http://127.0.0.1:5389','access-control-allow-credentials':'true'};
    if(route.request().method()==='OPTIONS'){await route.fallback();return;}
    let data:any;
    if(path==='/messages/unread')data={totalUnread:ownUnread+3,items:[{creatorId:'browser-smoke-model-id',unreadCount:ownUnread},{creatorId:'other-model',unreadCount:3}]};
    else if(path==='/messages/state')data={enabled:true,chatHistory:true,disclosureRequired:false,onboardingCompleted:true,disclosureVersion:1,memoryOptIn:false,longTermMemory:false,aiAvailable:true};
    else if(path==='/messages'){inboxRequests++;data={items:[{creator:{id:'browser-smoke-model-id',slug:'models_hub',displayName:'Models Hub',avatarUrl:null,verified:true},lastMessagePreview:'New incoming',lastMessageRole:'assistant',lastMessageAt:new Date().toISOString(),unreadCount:ownUnread},{creator:{id:'other-model',slug:'other_model',displayName:'Other model',avatarUrl:null,verified:false},lastMessagePreview:'Other incoming',lastMessageRole:'assistant',lastMessageAt:new Date().toISOString(),unreadCount:3}],nextCursor:null};}
    else if(path.endsWith('/read')){const batch=route.request().postDataJSON().messageIds;reads.push(batch);ownUnread=0;data={acknowledgedMessageIds:batch};}
    else if(path==='/messages/creator/browser-smoke-model-id')data={creator:{id:'browser-smoke-model-id',slug:'models_hub',displayName:'Models Hub'},items:ids.map((id,i)=>({id,role:'assistant',text:'New incoming '+i,occurredAt:new Date().toISOString(),incomingReadAt:ownUnread?null:new Date().toISOString()})),nextCursor:null};
    else {await route.fallback();return;}
    await route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto('/messages');
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('5');
  await expect(page.locator('.messages-thread .messages-unread-badge')).toHaveText(['2','3']);
  await page.reload();await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('5');
  await page.getByRole('button',{name:/Models Hub/}).click();
  await expect(page.getByText('New incoming 0',{exact:true})).toBeVisible();
  await expect.poll(()=>reads.flat().length).toBe(2);
  await page.getByRole('button',{name:'Back to messages'}).click();
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('3');
  await expect(page.locator('.messages-thread .messages-unread-badge')).toHaveText(['3']);
  const count=inboxRequests;
  await page.clock.install();await page.clock.fastForward(6500);
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('3');
  expect(inboxRequests).toBe(count);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'test-results/browser-smoke/unread-inbox-390.png'});
});

test("late native character reaction appears on the same persisted user bubble", async ({ page }) => {
  let historyRequests = 0;
  await page.route('http://127.0.0.1:5399/messages/creator/browser-smoke-model-id*', async route => {
    if (route.request().method() !== 'GET' || new URL(route.request().url()).pathname !== '/messages/creator/browser-smoke-model-id') {
      await route.fallback(); return;
    }
    historyRequests++;
    const occurredAt = '2026-12-07T10:00:00Z';
    await route.fulfill({ json: { creator: { id: 'browser-smoke-model-id', slug: 'models_hub', displayName: 'Models Hub' },
      items: [{ id: 'reaction-fixture-1', role: 'user', text: 'Good news!', occurredAt,
        ...(historyRequests > 1 ? { reaction: { emoji: '❤️', reactedAt: '2026-12-07T10:00:01Z' } } : {}) }], nextCursor: null } });
  });
  await page.goto('/messages/models_hub');
  const bubble = page.locator('.chat-bubble.mine').filter({ hasText: 'Good news!' });
  await expect(bubble).toHaveCount(1);
  await expect(bubble.getByRole('img', { name: 'Character reaction: ❤️' })).toBeVisible({ timeout: 12_000 });
  await expect(bubble).toHaveCount(1);
  await page.reload();
  await expect(bubble.getByRole('img', { name: 'Character reaction: ❤️' })).toBeVisible();
});

test("a confirmed ghost clears the local pending bubble and permits the next message", async ({ page }) => {
  const sent: string[] = [];
  await page.route("**/messages/creator/**", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as { clientMessageId: string; text: string };
    sent.push(body.text);
    await route.fulfill({ json: { status: "ghosted", userMessageId: body.clientMessageId } });
  });
  await page.goto("/messages/models_hub", { waitUntil: "domcontentloaded" });
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill("First ghost");
  await composer.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  await expect(page.locator(".chat-bubble.mine").filter({ hasText: "First ghost" })).toHaveCount(0);
  await composer.fill("Second ghost");
  await composer.press("Enter");
  await expect.poll(() => sent).toEqual(["First ghost", "Second ghost"]);
  await expect(page.locator(".chat-bubble.mine").filter({ hasText: "Second ghost" })).toHaveCount(0);
});
