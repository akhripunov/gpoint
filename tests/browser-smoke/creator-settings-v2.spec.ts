import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("Creator Settings manages only its Telegram channel and overview import settings", async ({ page }, testInfo) => {
  test.setTimeout(30000);
  const { errors } = await installMiniAppBrowserMocks(page);
  const creator = { id: "settings-fixture-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  let connected = true;
  let mode = "MANUAL";
  let paused = true;
  let hashtag: string | null = "gpoint";
  const patches: Array<Record<string, unknown>> = [];
  await page.route("http://127.0.0.1:5199/creator/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let data: unknown;
    if (url.pathname === "/creator/me") data = { creator, creatorRegistered: true, vip: null };
    else if (url.pathname === "/creator/channel/agreement") data = { agreement: null };
    else if (url.pathname === "/creator/me/dashboard") data = { creator, channel: { status: connected ? "CONNECTED" : "DISCONNECTED" }, stats: { importedPostCount: 0, publishedCount: 0, pendingCount: 0, failedCount: 0, followersCount: 1 }, importedPosts: [] };
    else if (url.pathname === "/creator/me/analytics") data = { followers: 1, profileViews: 2, activeChats: 0 };
    else if (url.pathname === "/creator/me/telegram-channel") {
      if (method === "PATCH") {
        const patch = route.request().postDataJSON() as Record<string, unknown>;
        patches.push(patch);
        if (typeof patch.importMode === "string") mode = patch.importMode;
        if (typeof patch.importPaused === "boolean") paused = patch.importPaused;
        if (typeof patch.importHashtag === "string" || patch.importHashtag === null) hashtag = patch.importHashtag as string | null;
      } else if (method === "DELETE") connected = false;
      data = { id: "settings-fixture-channel", title: "Models Hub", username: "private-channel-handle", avatarUrl: null, status: connected ? "CONNECTED" : "DISCONNECTED", importMode: mode, importPaused: paused, importHashtag: hashtag, lastSuccessfulIngestAt: "2026-12-10T12:00:00Z" };
    } else if (url.pathname === "/creator/channel/reverify" || url.pathname === "/creator/channel/selection/prepare") data = { requestId: "settings-request", challengeId: "settings-challenge", expiresAt: new Date(Date.now() + 60_000).toISOString() };
    else { await route.fallback(); return; }
    await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "http://127.0.0.1:5189", "access-control-allow-credentials": "true" }, json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  const importCard = dashboard.locator(".creator-dashboard-import-card");
  await expect(importCard).toHaveCount(1);
  await expect(importCard.getByRole("switch", { name: "Telegram import" })).not.toBeChecked();
  await expect(importCard.getByText("Manual mode is saved", { exact: true })).toBeVisible();
  await expect(importCard.getByRole("combobox", { name: "Import mode" })).toHaveCount(0);
  await importCard.getByRole("button", { name: "Change import mode" }).click();
  const modeSelect = importCard.getByRole("combobox", { name: "Import mode" });
  await modeSelect.click();
  const modeList = page.getByRole("listbox");
  await expect(modeList.getByRole("option", { name: "Auto", exact: true })).toBeVisible();
  await expect(modeList.getByRole("option", { name: "Hashtag", exact: true })).toBeVisible();
  await expect(modeList.getByRole("option", { name: "Manual", exact: true })).toHaveCount(0);
  await modeList.getByRole("option", { name: "Hashtag", exact: true }).click();
  const tagInput = importCard.getByRole("textbox", { name: "Import hashtag" });
  await tagInput.fill("models-hub");
  await importCard.getByRole("button", { name: "Save import settings" }).click();
  await expect.poll(() => mode).toBe("HASHTAG");
  await expect.poll(() => hashtag).toBe("models-hub");
  expect(patches.at(-1)).toEqual({ importMode: "HASHTAG", importHashtag: "models-hub" });
  await page.screenshot({ path: testInfo.outputPath("creator-settings-v2-overview-hashtag-390.png") });
  for (const [width, height] of [[320, 800], [360, 800], [390, 844], [430, 932], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Overview horizontal overflow at ${width}px`).toBe(true);
    await expect(importCard).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`creator-settings-v2-overview-hashtag-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  const importSwitch = importCard.getByRole("switch", { name: "Telegram import" });
  await importSwitch.click();
  await expect(importSwitch).toBeChecked();
  await expect.poll(() => paused).toBe(false);
  expect(mode).toBe("HASHTAG");
  expect(hashtag).toBe("models-hub");
  expect(patches.at(-1)).toEqual({ importPaused: false });

  await dashboard.getByRole("tab", { name: "Settings", exact: true }).click();
  const channelSettings = page.getByRole("region", { name: "Telegram channel settings" });
  await expect(channelSettings).toBeVisible();
  await expect(channelSettings.getByRole("heading", { name: "Models Hub", exact: true })).toBeVisible();
  await expect(channelSettings.getByText("Telegram channel", { exact: true })).toBeVisible();
  await expect(channelSettings.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByText("@private-channel-handle", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Last sync", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Creator display name")).toHaveCount(0);
  await expect(page.getByLabel("Creator handle")).toHaveCount(0);
  await expect(page.getByLabel("Creator bio")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save profile" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Re-verify" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Import mode" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("creator-settings-v2-connected-390.png") });
  for (const [width, height] of [[320, 800], [360, 800], [390, 844], [430, 932], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Settings horizontal overflow at ${width}px`).toBe(true);
    await expect(channelSettings).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`creator-settings-v2-connected-${width}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  const disconnect = channelSettings.getByRole("button", { name: "Disconnect channel" });
  await disconnect.click();
  const dialog = page.getByRole("alertdialog", { name: "Disconnect this channel?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("New posts will no longer be imported");
  await expect(dialog).toContainText("Previously imported GPoint posts, your character, memories, relationships, and conversations will remain");
  await page.screenshot({ path: testInfo.outputPath("creator-settings-v2-disconnect-confirmation-390.png") });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await disconnect.click();
  await page.getByRole("alertdialog", { name: "Disconnect this channel?" }).getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect.poll(() => connected).toBe(false);
  // Existing creators retain the dashboard after disconnecting their channel.
  await expect(page.locator(".gpoint-profile-mode-switch")).toBeVisible();
  await expect(dashboard).toBeVisible();
  await expect(page.getByRole("button", { name: /Become a creator/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Disconnect channel" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Connect your Telegram channel", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect channel", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("creator-settings-v2-not-connected-390.png") });
  for (const [width, height] of [[320, 800], [360, 800], [390, 844], [430, 932], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `Connect-state horizontal overflow at ${width}px`).toBe(true);
    await expect(page.getByRole("button", { name: "Connect channel", exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
