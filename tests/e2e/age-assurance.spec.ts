import { test, expect } from './test';

test('age gate language switches immediately and persists through the existing preference API', async ({ page }) => {
  let language = 'en';
  await page.route('**/me', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), appLanguage: language } });
  });
  await page.route('**/me/language', async route => {
    expect(route.request().method()).toBe('PATCH');
    language = route.request().postDataJSON().language;
    await route.fulfill({ json: { appLanguage: language } });
  });
  await page.route('**/app-age/state', route => route.fulfill({ json: {
    required: true, eligible: false, status: 'pending', method: 'unknown',
    assertedAt: null, expiresAt: null, selfAttestationAllowed: true,
  } }));
  await page.goto('/?e2eUserId=991234570');
  await expect(page.getByRole('heading', { name: 'Continue to GPoint' })).toBeVisible();
  await page.getByRole('combobox', { name: 'App language' }).click();
  await page.getByRole('option', { name: 'Русский' }).click();
  await expect(page.getByRole('heading', { name: 'Продолжить в GPoint' })).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveText(/Русский/);
  await expect.poll(() => language).toBe('ru');
  await page.reload();
  await expect(page.getByRole('combobox')).toHaveText(/Русский/);
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'Continue to GPoint' })).toBeVisible();
  await expect.poll(() => language).toBe('en');
});

test('an age-gate scenario can override the default E2E adult state', async ({ page }) => {
  await page.route('**/app-age/state', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      required: true,
      eligible: false,
      status: 'pending',
      method: 'unknown',
      assertedAt: null,
      expiresAt: null,
      selfAttestationAllowed: true,
    }),
  }));

  await page.goto('/?e2eUserId=991234568');

  await expect(page.getByRole('heading', { name: 'Continue to GPoint' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'I am 18+' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toHaveCount(0);
});

test('one entry screen records age, current Terms and Privacy, and AI disclosure together', async ({ page }, testInfo) => {
  const notice = {
    accepted: false,
    termsAccepted: false,
    privacyAccepted: false,
    disclosureAccepted: false,
    termsVersion: 'gpoint-terms-v3',
    privacyVersion: 'gpoint-privacy-v3',
    disclosureVersion: 3,
    termsUrl: 'https://gpoint.example/terms',
    privacyUrl: 'https://gpoint.example/privacy',
  };
  let ageWrites = 0;
  let policyWrites = 0;
  await page.route('**/app-age/state', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ required: true, eligible: false, status: 'pending', method: 'unknown', assertedAt: null, expiresAt: null, selfAttestationAllowed: true, creatorPolicyNotice: notice }),
  }));
  await page.route('**/app-age/self-attest', async (route) => {
    ageWrites++;
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ required: false, eligible: true, status: 'self_attested', method: 'self_attested', assertedAt: '2026-12-07T00:00:00.000Z', expiresAt: null, selfAttestationAllowed: true, creatorPolicyNotice: notice }) });
  });
  await page.route('**/age-assurance/policy-acceptance', async (route) => {
    policyWrites++;
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ...notice, accepted: true, termsAccepted: true, privacyAccepted: true, disclosureAccepted: true }) });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?e2eUserId=991234569');
  await expect(page.getByRole('heading', { name: 'Continue to GPoint' })).toBeVisible();
  await expect(page.getByText('Confirm that you are at least 18. This is self-attestation, not document verification.')).toBeVisible();
  await expect(page.getByText(/AI character acting on behalf of its creator/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Terms of Use' })).toHaveAttribute('href', notice.termsUrl);
  await expect(page.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', notice.privacyUrl);
  await expect(page.locator('.age-assurance-gate .age-gate-language').getByRole('combobox')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'I am 18+, accept the terms' })).toBeVisible();
  for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 393, height: 852 }, { width: 430, height: 932 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('button', { name: 'I am 18+, accept the terms' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('unified-onboarding.png'), fullPage: true });
  await page.getByRole('button', { name: 'I am 18+, accept the terms' }).click();
  await expect(page.locator('.age-assurance-gate')).toHaveCount(0);
  await expect(page.locator('.bottom-nav')).toBeVisible();
  expect(ageWrites).toBe(1);
  expect(policyWrites).toBe(1);
});

test('current age and policy acceptance do not prompt again on the next entry', async ({ page }) => {
  await page.route('**/app-age/state', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ required: false, eligible: true, status: 'verified', method: 'document', assertedAt: null, expiresAt: null, selfAttestationAllowed: true,
      creatorPolicyNotice: { accepted: true, termsAccepted: true, privacyAccepted: true, disclosureAccepted: true, termsVersion: 'gpoint-terms-v3', privacyVersion: 'gpoint-privacy-v3', disclosureVersion: 3, termsUrl: 'https://gpoint.example/terms', privacyUrl: 'https://gpoint.example/privacy' } }),
  }));
  await page.goto('/?e2eUserId=991234570');
  await expect(page.locator('.age-assurance-gate')).toHaveCount(0);
  await expect(page.locator('.bottom-nav')).toBeVisible();
});
