import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("Creator Earnings keeps unavailable balances honest and supports nested conversation details", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const screenshotDir = process.env.CREATOR_EARNINGS_SCREENSHOT_DIR ?? "test-results/browser-smoke";
  await mkdir(screenshotDir, { recursive: true });
  const creator = { id: "synthetic-owner-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    if (path === "/creator/me") data = { creator, creatorRegistered: true, vip: null };
    else if (path === "/creator/me/dashboard") data = { creator, channel: null, stats: null, importedPosts: [] };
    else if (path === "/creator/me/telegram-channel") data = { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false };
    else if (path === "/creator/me/analytics") data = { followers: 0, profileViews: 0, activeChats: 0 };
    else if (path === "/creator/me/earnings") data = {
      creatorId: creator.id, screenStatus: "ready",
      accounting: { status: "unavailable", unit: "XTR", thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: "not_active" },
      payments: { status: "disabled", unit: "XTR" },
      sources: { conversations: "coming_soon", paidContent: "coming_soon", tips: "coming_soon", referrals: "coming_soon" },
    };
    else { await route.fallback(); return; }
    await route.fulfill({ json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await expect(dashboard).toBeVisible();
  await expect(dashboard.getByRole("tab", { name: "Earnings", exact: true })).toBeVisible();
  await dashboard.getByRole("tab", { name: "Earnings", exact: true }).click();
  await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
  await expect(page.getByText("TOTAL EARNINGS")).toBeVisible();
  await expect(page.getByText("Available for withdrawal")).toBeVisible();
  for (const label of ["Conversations", "Paid content", "Tips", "Referrals"]) await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText("No transactions yet")).toBeVisible();
  await expect(page.getByText(/once monetization is activated/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw funds" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw funds" })).toBeDisabled();
  await expect(page.locator(".creator-earnings-source-total")).toHaveCount(4);
  expect((await page.locator(".creator-earnings-source-total").allTextContents()).map(text => text.trim())).toEqual(["—", "—", "—", "—"]);
  await expect(page.locator(".creator-earnings-total")).toContainText("—");

  const originalUrl = page.url();
  await page.getByRole("button", { name: "Conversations, open earnings details" }).click();
  const detail = page.getByRole("region", { name: "Conversation earnings details" });
  await expect(detail).toBeVisible();
  const backButton = detail.getByRole("button", { name: "Back to revenue sources" });
  const conversationsHeading = detail.getByRole("heading", { name: "Conversations" });
  await expect(backButton).toBeVisible();
  await expect(conversationsHeading).toBeVisible();
  const headerGeometry = await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>(".creator-conversation-earnings-back")!;
    const heading = document.querySelector<HTMLElement>(".creator-conversation-earnings-heading h2")!;
    const rect = button.getBoundingClientRect();
    const headingRect = heading.getBoundingClientRect();
    const header = document.querySelector<HTMLElement>(".creator-conversation-earnings-heading")!;
    const how = document.querySelector<HTMLElement>(".creator-conversation-how")!;
    const style = getComputedStyle(button);
    return { width: rect.width, height: rect.height, gap: headingRect.left - rect.right, headingFontSize: getComputedStyle(heading).fontSize, sectionGap: how.getBoundingClientRect().top - header.getBoundingClientRect().bottom, text: button.innerText.trim(), background: style.backgroundColor, border: style.borderTopWidth };
  });
  expect(headerGeometry.width).toBeGreaterThanOrEqual(44);
  expect(headerGeometry.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(headerGeometry.gap - 4)).toBeLessThanOrEqual(1);
  expect(headerGeometry.headingFontSize).toBe("20px");
  expect(Math.abs(headerGeometry.sectionGap - 8)).toBeLessThanOrEqual(1);
  expect(headerGeometry.text).toBe("");
  expect(headerGeometry.background).toBe("rgba(0, 0, 0, 0)");
  expect(headerGeometry.border).toBe("0px");
  await expect(detail.getByText("Coming soon")).toHaveCount(0);
  await expect(detail.getByRole("heading", { name: "How it works" })).toBeVisible();
  await expect(detail.getByText("GPoint shares 20% of each subscription with the creators whose AI personas the subscriber chats with. The more a subscriber interacts with your AI, the larger your share of their subscription.", { exact: true })).toBeVisible();
  await expect(detail.getByText("This month", { exact: true })).toBeVisible();
  for (const label of ["GPoint creator pool", "Participating creators", "Subscribers chatting with your AI", "Your effective share"]) await expect(detail.getByText(label, { exact: true })).toBeVisible();
  const creatorPool = detail.locator(".creator-conversation-metric").filter({ hasText: "GPoint creator pool" });
  await expect(creatorPool.locator("strong")).toHaveText("—");
  await expect(creatorPool.locator(".creator-conversation-stars")).toBeVisible();
  const estimateCard = detail.locator(".creator-conversation-estimate");
  await expect(estimateCard.locator(".creator-conversation-stars")).toBeVisible();
  const goldStyles = await page.evaluate(() => ({
    poolStar: getComputedStyle(document.querySelector<HTMLElement>(".creator-conversation-metric .creator-conversation-stars")!).color,
    estimateStar: getComputedStyle(document.querySelector<HTMLElement>(".creator-conversation-estimate .creator-conversation-stars")!).color,
    estimateBorder: getComputedStyle(document.querySelector<HTMLElement>(".creator-conversation-estimate")!).borderTopColor,
    estimateBackground: getComputedStyle(document.querySelector<HTMLElement>(".creator-conversation-estimate")!).backgroundImage,
  }));
  expect(goldStyles.poolStar).toBe("rgb(245, 191, 54)");
  expect(goldStyles.estimateStar).toBe("rgb(245, 191, 54)");
  expect(goldStyles.estimateBorder).toContain("0.72");
  expect(goldStyles.estimateBackground).toContain("radial-gradient");
  expect(goldStyles.estimateBackground).toContain("245, 191, 54");
  expect((await detail.locator(".creator-conversation-metric strong").allTextContents()).map(text => text.trim())).toEqual(["—", "—", "—", "—%"]);
  await expect(detail.getByRole("heading", { name: "Your earnings this month" })).toBeVisible();
  await expect(detail.getByText("Estimated earnings")).toBeVisible();
  await expect(detail.getByRole("heading", { name: "Earnings history" })).toBeVisible();
  await expect(detail.getByText("No earnings history yet")).toBeVisible();
  await expect(page.locator(".gpoint-app-header")).toBeVisible();
  await expect(page.locator(".gpoint-profile-mode-switch")).toBeVisible();
  await expect(dashboard.getByRole("tab", { name: "Earnings", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
  expect(page.url()).toBe(originalUrl);

  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(detail).toBeVisible();
    const backBox = await backButton.boundingBox();
    const headingBox = await conversationsHeading.boundingBox();
    expect(backBox).not.toBeNull();
    expect(headingBox).not.toBeNull();
    expect(backBox!.width).toBeGreaterThanOrEqual(44);
    expect(backBox!.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(headingBox!.x - backBox!.x - backBox!.width - 4)).toBeLessThanOrEqual(1);
    await expect(conversationsHeading).toHaveCSS("font-size", "20px");
    const sectionGap = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>(".creator-conversation-earnings-heading")!;
      const how = document.querySelector<HTMLElement>(".creator-conversation-how")!;
      return how.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    });
    expect(Math.abs(sectionGap - 8)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: join(screenshotDir, `creator-conversations-earnings-${width}x${height}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollBy(0, 120));
  const historyPanel = detail.locator(".creator-conversation-history-empty");
  const historyBox = await historyPanel.boundingBox();
  const navBox = await page.getByRole("navigation", { name: "Primary navigation" }).boundingBox();
  expect(historyBox).not.toBeNull();
  expect(navBox).not.toBeNull();
  expect(historyBox!.y + historyBox!.height).toBeLessThan(navBox!.y);
  await expect(detail.getByText("No earnings history yet")).toBeVisible();
  await expect(detail.getByText("Coming soon")).toHaveCount(0);
  await page.screenshot({ path: join(screenshotDir, "creator-conversations-earnings-390x844-history.png") });
  await detail.getByRole("button", { name: "Back to revenue sources" }).click();
  await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Conversations, open earnings details" })).toBeVisible();
  expect(page.url()).toBe(originalUrl);

  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
    await page.screenshot({ path: join(screenshotDir, `creator-earnings-${width}x${height}.png`) });
  }
  await page.getByRole("button", { name: "Referrals, open earnings details" }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const referrals = page.getByRole("region", { name: "Creator referral details" });
  await expect(referrals).toBeVisible();
  const referralsHeading = referrals.getByRole("heading", { name: "Referrals" });
  const referralsBack = referrals.getByRole("button", { name: "Back to revenue sources" });
  await expect(referralsHeading).toBeVisible();
  await expect(referrals.getByText("Invite other creators to GPoint and earn 5% of their earnings for the first 12 months. Your rewards are paid by GPoint and do not reduce their income.", { exact: true })).toBeVisible();
  await expect(referrals.getByText("Referral link unavailable", { exact: true })).toBeVisible();
  await expect(referrals.getByRole("button", { name: "Copy link" })).toBeDisabled();
  await expect(referrals.getByRole("button", { name: "Share invite link" })).toBeDisabled();
  await expect(referrals.getByRole("link")).toHaveCount(0);
  await expect(referrals.getByText("This month", { exact: true })).toBeVisible();
  const referralStats = referrals.getByRole("region", { name: "Referral statistics" });
  for (const label of ["Invited creators", "Active creators", "Referral link clicks", "Commission rate"]) await expect(referralStats.getByText(label, { exact: true })).toBeVisible();
  for (const label of ["Your earnings this month", "Referral rewards", "No invited creators yet", "No earnings history yet"]) await expect(referrals.getByText(label, { exact: true })).toBeVisible();
  const referralMetricValues = await referrals.locator(".creator-conversation-metric strong").allTextContents();
  expect(referralMetricValues.map(text => text.trim())).toEqual(["—", "—", "—", "5%"]);
  await expect(referralStats.locator(".creator-conversation-metric").filter({ hasText: "Referral link clicks" }).locator("svg")).toHaveCount(0);
  const commissionRate = referralStats.locator(".creator-conversation-metric").filter({ hasText: "Commission rate" }).locator("strong");
  await expect(commissionRate).toHaveClass(/is-accent/);
  await expect(commissionRate).toHaveCSS("color", "rgb(232, 178, 166)");
  await expect(referrals.getByText("Coming soon")).toHaveCount(0);
  const referralStars = await referrals.locator(".creator-conversation-stars").evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color));
  expect(referralStars.length).toBe(1);
  expect(referralStars.every(color => color === "rgb(245, 191, 54)")).toBe(true);
  expect(page.url()).toBe(originalUrl);

  for (const [width, height] of [[360, 800], [390, 844], [393, 852], [430, 932]] as const) {
    await page.setViewportSize({ width, height });
    const referralGeometry = await page.evaluate(() => {
      const detail = document.querySelector<HTMLElement>(".creator-referrals-earnings")!;
      const how = document.querySelector<HTMLElement>(".creator-referrals-earnings .creator-conversation-how")!.getBoundingClientRect();
      const link = document.querySelector<HTMLElement>(".creator-referral-link-card")!.getBoundingClientRect();
      const statistics = document.querySelector<HTMLElement>(".creator-referrals-earnings .creator-conversation-distribution")!.getBoundingClientRect();
      const period = document.querySelector<HTMLElement>(".creator-referrals-earnings .creator-conversation-section-heading span")!;
      const field = document.querySelector<HTMLElement>(".creator-referral-link-card .referral-link-value")!;
      const actions = [...document.querySelectorAll<HTMLElement>(".creator-referral-link-actions button")];
      return {
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        viewportWidth: window.innerWidth,
        detail: detail.getBoundingClientRect().toJSON(),
        how: how.toJSON(), link: link.toJSON(), statistics: statistics.toJSON(),
        periodFits: period.scrollWidth <= period.clientWidth,
        fieldHeight: field.getBoundingClientRect().height,
        buttonHeights: actions.map(action => action.getBoundingClientRect().height),
      };
    });
    expect(referralGeometry.documentWidth).toBeLessThanOrEqual(width);
    expect(referralGeometry.bodyWidth).toBeLessThanOrEqual(width);
    expect(referralGeometry.viewportWidth).toBe(width);
    expect(referralGeometry.periodFits).toBe(true);
    expect(referralGeometry.fieldHeight).toBe(44);
    expect(referralGeometry.buttonHeights).toEqual([44]);
    for (const box of [referralGeometry.how, referralGeometry.link, referralGeometry.statistics]) {
      expect(Math.abs(box.x - referralGeometry.detail.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.right - referralGeometry.detail.right)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.x - (width - box.right))).toBeLessThanOrEqual(1);
    }
    const backBox = await referralsBack.boundingBox();
    const headingBox = await referralsHeading.boundingBox();
    expect(backBox).not.toBeNull();
    expect(headingBox).not.toBeNull();
    expect(backBox!.width).toBeGreaterThanOrEqual(44);
    expect(backBox!.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(headingBox!.x - backBox!.x - backBox!.width - 4)).toBeLessThanOrEqual(1);
    await expect(referralsHeading).toHaveCSS("font-size", "20px");
    await page.screenshot({ path: join(screenshotDir, `creator-referrals-earnings-${width}x${height}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const referralHistory = referrals.locator(".creator-conversation-history-empty").last();
  const referralHistoryBox = await referralHistory.boundingBox();
  const referralNavBox = await page.getByRole("navigation", { name: "Primary navigation" }).boundingBox();
  expect(referralHistoryBox).not.toBeNull();
  expect(referralNavBox).not.toBeNull();
  expect(referralHistoryBox!.y + referralHistoryBox!.height).toBeLessThan(referralNavBox!.y);
  await expect(referrals.getByText("No invited creators yet")).toBeVisible();
  await expect(referrals.getByText("No earnings history yet")).toBeVisible();
  await page.screenshot({ path: join(screenshotDir, "creator-referrals-earnings-390x844-history.png") });
  await referralsBack.click();
  await expect(page.getByRole("region", { name: "Creator earnings" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("button", { name: "Referrals, open earnings details" })).toBeVisible();
  expect(page.url()).toBe(originalUrl);
  await expect(dashboard).toBeVisible();
  expect(errors).toEqual([]);
});

test("Creator Earnings reports API failures and offers a retry without showing a balance", async ({ page }) => {
  await installMiniAppBrowserMocks(page);
  let earningsRequests = 0;
  const creator = { id: "synthetic-owner-creator", displayName: "Maya", slug: "maya", bio: "", status: "APPROVED" };
  await page.route("http://127.0.0.1:5399/creator/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown;
    let status = 200;
    if (path === "/creator/me") data = { creator, creatorRegistered: true, vip: null };
    else if (path === "/creator/me/dashboard") data = { creator, channel: null, stats: null, importedPosts: [] };
    else if (path === "/creator/me/telegram-channel") data = { id: "fixture-channel", title: "Maya Channel", status: "CONNECTED", publicationMode: "MINI_APP_AND_WEB", importPaused: false };
    else if (path === "/creator/me/analytics") data = { followers: 0, profileViews: 0, activeChats: 0 };
    else if (path === "/creator/me/earnings") { earningsRequests++; status = 503; data = { code: "TEMPORARILY_UNAVAILABLE" }; }
    else { await route.fallback(); return; }
    await route.fulfill({ status, json: data });
  });

  await page.goto("/creator/dashboard", { waitUntil: "domcontentloaded" });
  const dashboard = page.getByRole("region", { name: "Creator Dashboard" });
  await dashboard.getByRole("tab", { name: "Earnings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Earnings are temporarily unavailable" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const attempts = earningsRequests;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => earningsRequests).toBeGreaterThan(attempts);
  await expect(page.getByText("—", { exact: true })).toHaveCount(0);
});
