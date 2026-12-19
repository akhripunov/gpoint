import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("production without published Creator Messages Terms keeps age-only onboarding", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page, { ageAssuranceRequired: false });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".age-assurance-gate")).toHaveCount(0);
  await expect(page.locator(".bottom-nav")).toBeVisible();
  expect(errors).toEqual([]);
});

test("new user without published Creator Messages Terms can complete only the required age attestation", async ({ page }) => {
  const policyRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/age-assurance/policy-acceptance")) policyRequests.push(request.url());
  });
  const { errors } = await installMiniAppBrowserMocks(page, { ageAssuranceRequired: true });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Continue to GPoint" })).toBeVisible();
  await expect(page.getByText("Confirm that you are at least 18. This is self-attestation, not document verification.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Terms of Use" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveCount(0);
  await expect(page.locator(".age-assurance-gate button")).toHaveCount(1);
  await page.getByRole("button", { name: "I am 18+" }).click();
  await expect(page.locator(".age-assurance-gate")).toHaveCount(0);
  await expect(page.locator(".bottom-nav")).toBeVisible();
  expect(policyRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("published Terms and Privacy stay on the unified onboarding and are accepted after age attestation", async ({ page }) => {
  const notice = {
    accepted: false,
    termsAccepted: false,
    privacyAccepted: false,
    disclosureAccepted: false,
    termsVersion: "terms-production-v1",
    privacyVersion: "privacy-production-v1",
    disclosureVersion: 1,
    termsUrl: "https://gpoint.example/terms",
    privacyUrl: "https://gpoint.example/privacy",
  };
  const policyWrites: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/age-assurance/policy-acceptance")) policyWrites.push(request.postData() ?? "");
  });
  const { errors } = await installMiniAppBrowserMocks(page, { ageAssuranceRequired: true, creatorPolicyNotice: notice });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link", { name: "Terms of Use" })).toHaveAttribute("href", notice.termsUrl);
  await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", notice.privacyUrl);
  await expect(page.getByText(/AI character acting on behalf of its creator/)).toBeVisible();
  await expect(page.locator(".age-assurance-gate button")).toHaveCount(1);
  await page.getByRole("button", { name: "I am 18+, accept the terms" }).click();
  await expect(page.locator(".age-assurance-gate")).toHaveCount(0);
  await expect(page.locator(".bottom-nav")).toBeVisible();
  expect(policyWrites).toHaveLength(1);
  expect(JSON.parse(policyWrites[0])).toEqual({
    termsAccepted: true, privacyAccepted: true,
    termsVersion: notice.termsVersion, privacyVersion: notice.privacyVersion,
    disclosureVersion: notice.disclosureVersion,
  });
  expect(errors).toEqual([]);
});

test("REG-085 — self-attestation success exits the age gate", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page, { ageAssuranceRequired: true });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Continue to GPoint" })).toBeVisible();
  await page.getByRole("button", { name: "I am 18+" }).click();
  await expect(page.locator(".age-assurance-gate")).toHaveCount(0);
  await expect(page.locator(".bottom-nav")).toBeVisible();
  expect(errors).toEqual([]);
});

test("REG-085 — failed self-attestation stays blocked and offers retry", async ({ page }) => {
  const { errors } = await installMiniAppBrowserMocks(page, {
    ageAssuranceRequired: true,
    ageAttestationWriteStatus: 503,
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Continue to GPoint" })).toBeVisible();
  await page.getByRole("button", { name: "I am 18+" }).click();
  await expect(page.getByRole("heading", { name: "Continue to GPoint" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Could not save acceptance. Please try again.");
  await expect(page.getByRole("button", { name: "I am 18+" })).toBeEnabled();
  await expect(page.locator(".age-assurance-gate")).toBeVisible();
  await expect(page.locator(".bottom-nav")).toHaveCount(0);
  expect(errors).toEqual([
    "Failed to load resource: the server responded with a status of 503 (Service Unavailable)",
  ]);
});
