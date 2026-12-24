import { expect, test, type Page } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

const runtimeErrors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }, testInfo) => {
  const { errors } = await installMiniAppBrowserMocks(page, {
    telegramStartParam: testInfo.title.startsWith("C —") ? "model_models_hub" : undefined,
    ageAssuranceRequired: testInfo.title.includes("age assurance blocked"),
  });
  runtimeErrors.set(page, errors);
});

test("A — direct /model/:handle resolves the model", async ({ page }, testInfo) => {
  console.log("DIRECT_ROUTE_START");
  await page.goto("/model/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toContainText("Models Hub");
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_models_hub$/);
  const avatar = page.locator(".model-profile-avatar img");
  await expect(avatar).toHaveAttribute("src", /fixture-avatar/);
  await expect.poll(() => avatar.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath("model-profile-channel-avatar.png") });
  console.log("DIRECT_ROUTE_PASS");
});

test("A2 — unavailable channel avatar falls back to initials", async ({ page }) => {
  await page.route("**/media/assets/fixture-avatar", (route) => route.fulfill({ status: 404, body: "missing" }));
  await page.goto("/model/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toContainText("Models Hub");
  await expect(page.locator(".model-profile-avatar img")).toHaveCount(0);
  await expect(page.locator(".model-profile-avatar")).toHaveText("MO");
});

test("B — unknown handle shows Model unavailable", async ({ page }) => {
  console.log("INVALID_ROUTE_START");
  await page.goto("/model/unknown-model", { waitUntil: "domcontentloaded" });
  console.log("INVALID_ROUTE_LOADED", page.url());
  await expect(page.getByRole("heading", { name: "Model unavailable" })).toBeVisible();
  console.log("INVALID_ROUTE_PASS");
});

test("C — Telegram start parameter resolves the same model", async ({ page }) => {
  console.log("START_PARAM_START");
  await page.goto("/?tgWebAppStartParam=model_models_hub", {
    waitUntil: "domcontentloaded",
  });
  await expect(page.locator("h1")).toContainText("Models Hub");
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_models_hub$/);
  console.log("START_PARAM_PASS");
});

test("D — feed creator action opens the model profile", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const card = page.getByRole("article", { name: /Post by Models Hub/ });
  await expect(card).toBeVisible();
  await card.locator(".post-creator").click();
  await expect(page.locator("h1")).toContainText("Models Hub");
  await expect(page).toHaveURL(/\/miniapp\?gpointLaunch=model_models_hub$/);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toContainText("Models Hub");
  await expect(page.locator(".bottom-nav")).toBeVisible();
  await page.locator(".bottom-nav").getByText("Messages", { exact: true }).click();
  await page.goBack();
  await expect(page.locator("h1")).toContainText("Models Hub");
  await expect(page.locator(".bottom-nav")).toBeVisible();
  console.log("FEED_CREATOR_CLICK_PASS");
});

test("E — share action produces the canonical current-model URL", async ({ page }) => {
  await page.goto("/model/models_hub", { waitUntil: "domcontentloaded" });
  await expect(page.locator("h1")).toContainText("Models Hub");
  await page.getByRole("button", { name: /Share Models Hub/ }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { __sharedUrl?: string }).__sharedUrl))
    .toBe("https://gpoint.one/model/models_hub");
  console.log("SHARE_PASS");
});

test("F — post click, 3-column grid, bottom nav and 390×844 layout", async ({ page }, testInfo) => {
  console.log("FEED_POST_CLICK_START");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const card = page.getByRole("article", { name: /Post by Models Hub/ });
  await expect(card).toBeVisible();
  await card.locator(".post-caption").click();
  await expect(page.locator("h1")).toContainText("Models Hub");
  console.log("FEED_POST_CLICK_PASS");

  const grid = page.locator(".free-grid");
  await expect(grid).toBeVisible();
  const columns = await grid.evaluate((element) =>
    getComputedStyle(element).gridTemplateColumns.split(" ").length,
  );
  expect(columns).toBe(3);
  await expect(page.locator(".bottom-nav")).toBeVisible();
  const layout = await page.evaluate(() => {
    const nav = document.querySelector(".bottom-nav")!.getBoundingClientRect();
    const profile = document.querySelector(".profile-view")!.getBoundingClientRect();
    return {
      viewport: [innerWidth, innerHeight],
      docWidth: document.documentElement.scrollWidth,
      navTop: nav.top,
      navBottom: nav.bottom,
      profileBottom: profile.bottom,
      pageHeight: document.documentElement.scrollHeight,
    };
  });
  expect(layout.viewport).toEqual([390, 844]);
  expect(layout.docWidth).toBeLessThanOrEqual(390);
  // The canonical floating navigation reserves a 12px bottom margin.
  expect(layout.navBottom).toBe(832);
  expect(layout.pageHeight).toBeGreaterThan(844);
  await page.screenshot({ path: testInfo.outputPath("model-profile-390x844.png") });
  expect(runtimeErrors.get(page)).toEqual([]);
  console.log("LAYOUT_PASS", JSON.stringify(layout));
});

test("shared profile content switcher preserves Mini App grid and layout", async ({ page }, testInfo) => {
  await page.goto("/model/models_hub");
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  const selector = page.locator(".model-profile-selector");
  await selector.locator("summary").click();
  await selector.getByRole("button", { name: "Reels", exact: true }).click();
  await expect(selector.locator("summary")).toHaveText("Reels");
  await expect(page.getByText("No reels yet.", { exact: true })).toBeVisible();
  await selector.locator("summary").click();
  await selector.getByRole("button", { name: "Media", exact: true }).click();
  await expect(selector.locator("summary")).toHaveText("Media");
  await selector.locator("summary").click();
  await selector.getByRole("button", { name: "Posts", exact: true }).click();
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.locator(".model-profile-post-list .post-card").first()).toBeVisible();
  await page.getByRole("button", { name: "Grid view" }).click();
  await page.screenshot({ path: testInfo.outputPath("miniapp-model-390.png"), fullPage: true });
  expect(runtimeErrors.get(page)).toEqual([]);
});
