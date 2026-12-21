import { expect, test, type Page } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

async function profileResponses(page: Page, initial: boolean | null | undefined) {
  await installMiniAppBrowserMocks(page);
  let ownership = initial;
  let reads = 0;
  await page.route("http://127.0.0.1:5399/creator/me", async route => {
    await route.fulfill({ status: 503, headers: { "access-control-allow-origin": "http://127.0.0.1:5389" }, json: { message: "Unavailable" } });
  });
  await page.route("http://127.0.0.1:5399/creators/models_hub", async route => {
    reads++;
    await route.fulfill({ headers: { "access-control-allow-origin": "http://127.0.0.1:5389" }, json: {
      id: "browser-smoke-model-id", slug: "models_hub", displayName: "Models Hub", bio: null,
      avatarUrl: null, channelAvatarUrl: null, coverUrl: null, verified: false,
      vipPriceStars: null, tags: [], posts: [], following: false, followersCount: 0,
      viewerOwnsCreator: ownership,
    } });
  });
  return { setOwnership: (value: boolean) => { ownership = value; }, reads: () => reads };
}

for (const [label, owns] of [["viewer without a creator", false], ["owner of a different creator", false], ["owner of this creator", true]] as const) {
  test(`profile gift visibility for ${label} when creator/me fails`, async ({ page }) => {
    await profileResponses(page, owns);
    await page.goto("/model/models_hub");
    await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
    const gift = page.getByRole("button", { name: "Send a gift" });
    if (owns) await expect(gift).toHaveCount(0);
    else {
      await expect(gift).toBeVisible();
      await gift.click();
      await expect(page.getByRole("dialog").getByRole("heading", { name: "Send a gift" })).toBeVisible();
    }
  });
}

test("unknown ownership offers recovery without enabling self-gifting", async ({ page }) => {
  const responses = await profileResponses(page, null);
  await page.goto("/model/models_hub");
  await expect(page.getByRole("heading", { name: "Models Hub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send a gift" })).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("Gift availability could not be checked");
  responses.setOwnership(false);
  await page.getByRole("button", { name: "Retry gift availability" }).click();
  await expect(page.getByRole("button", { name: "Send a gift" })).toBeVisible();
  expect(responses.reads()).toBeGreaterThan(1);
});

test("a failed profile request can be retried", async ({ page }) => {
  await profileResponses(page, false);
  let unavailable = true;
  await page.route("http://127.0.0.1:5399/creators/models_hub", async route => {
    if (unavailable) {
      await route.fulfill({ status: 404, headers: { "access-control-allow-origin": "http://127.0.0.1:5389" }, json: { message: "Unavailable" } });
    } else {
      await route.fallback();
    }
  });
  await page.goto("/model/models_hub");
  await expect(page.getByRole("heading", { name: "Model unavailable" })).toBeVisible();
  unavailable = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("button", { name: "Send a gift" })).toBeVisible();
});
