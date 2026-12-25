import test from 'node:test';
import assert from 'node:assert/strict';
import { productionMonetizationConfigured, productionPilotAllowed, telegramIdentityFingerprint } from '../src/monetization-environment.js';
import { PLUS_PLAN, PRO_PLAN, purchasablePlan, subscriptionPlans } from '../src/premium-plans.js';
import { authorizedOrder, premiumFlags } from '../src/premium-subscription.js';
import { referralFlags } from '../src/user-referral-policy.js';
import { createSession, createVerifiedTelegramProductionSession, resolveVerifiedTelegramProductionSession } from '../src/session.js';
import { approvedTransitionTime } from '../src/user-referral.js';
import { aiCostPolicy } from '../src/ai-cost-control.js';

const env = { GPOINT_PAYMENT_SUPPORT_URL: 'mailto:test@example.org', GPOINT_PAYMENT_TERMS_URL: 'https://example.org/terms', NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production', TELEGRAM_BOT_TOKEN: 'test-token',
  TELEGRAM_WEBHOOK_SECRET: 'test-secret', GPOINT_MONETIZATION_SCOPE: 'pilot', GPOINT_MONETIZATION_PILOT_IDS: '123,456',
  GPOINT_PREMIUM_PURCHASE: 'true', GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true' };
test('production requires isolated configuration, explicit pilot and price', () => {
  assert.equal(productionMonetizationConfigured(env), true);
  assert.equal(productionMonetizationConfigured({ ...env, GPOINT_PREMIUM_TEST_MODE: 'true' }), false);
  assert.equal(productionPilotAllowed('123', env), true);
  assert.equal(productionPilotAllowed('1234', env), false);
  assert.equal(productionPilotAllowed('123', { ...env, GPOINT_MONETIZATION_SCOPE: 'all' }), false);
  assert.equal(premiumFlags(env).purchase, false);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '100' }).purchase, false);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '100', GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true', GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z' }).purchase, true);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_ENFORCEMENT: 'true' }).enforcement, false);
  assert.equal(referralFlags({ ...env, GPOINT_AI_ACCESS_ENFORCEMENT: 'true' }).enforcement, false);
  assert.equal(referralFlags({ ...env, GPOINT_AI_ACCESS_ENFORCEMENT: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true' }).enforcement, false);
  const budget = { REDIS_URL: 'redis://localhost', GPOINT_AI_COST_CONTROL: 'true', GPOINT_AI_DAILY_REQUEST_LIMIT: '10',
    GPOINT_AI_DAILY_USER_BUDGET_MICROUSD: '100', GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD: '1000',
    GPOINT_AI_MAX_REQUEST_MICROUSD: '10', GPOINT_AI_USER_CONCURRENCY: '1' };
  assert.equal(referralFlags({ ...env, ...budget, GPOINT_AI_ACCESS_ENFORCEMENT: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true' }).enforcement, true);
  assert.equal(premiumFlags({ ...env, GPOINT_MONETIZATION_SCOPE: 'shadow', GPOINT_PREMIUM_PRICE_STARS: '100' }).purchase, false);
  assert.equal(referralFlags({ ...env, GPOINT_MONETIZATION_SCOPE: 'shadow' }).trial, false);
});
test('public Plus cannot be sold without approved entitlement enforcement', () => {
  const all = { ...env, GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_PREMIUM_PRICE_STARS: '499', GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z', GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true',
    GPOINT_CREATOR_REVENUE_ACCOUNTING: 'true', GPOINT_CREATOR_REVENUE_START_AT: '2020-01-01T00:00:00.000Z' };
  const legacyBudget = { GPOINT_PREMIUM_ENFORCEMENT: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
    REDIS_URL: 'redis://localhost', GPOINT_AI_COST_CONTROL: 'true', GPOINT_AI_DAILY_USER_BUDGET_MICROUSD: '100',
    GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD: '1000', GPOINT_AI_MAX_REQUEST_MICROUSD: '10', GPOINT_AI_USER_CONCURRENCY: '1' };
  const enforcement = { GPOINT_PREMIUM_ENFORCEMENT: 'true', GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true',
    GPOINT_POINTS_ENFORCEMENT: 'true' };
  assert.equal(premiumFlags(all).purchase, false);
  assert.equal(premiumFlags({ ...all, ...legacyBudget }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_PREMIUM_ENFORCEMENT: 'false' }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_POINTS_ENFORCEMENT: 'false' }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement }).purchase, true);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_PREMIUM_PRICE_STARS: '240' }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_PAYMENT_PILOT_PRICING: 'true' }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_MONETIZATION_ALL_APPROVED: 'false' }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_PUBLIC_ACCESS_START_AT: '' }).purchase, false);
  assert.equal(premiumFlags({ ...all, ...enforcement, GPOINT_PUBLIC_ACCESS_START_AT: '2999-01-01T00:00:00.000Z' }).purchase, false);
});
test('only Telegram-verified production sessions match the configured bot identity', () => {
  const identity = telegramIdentityFingerprint('test-token');
  const normal = createSession('u');
  const verified = createVerifiedTelegramProductionSession('u', identity);
  assert.equal(resolveVerifiedTelegramProductionSession(normal, identity), null);
  assert.equal(resolveVerifiedTelegramProductionSession(verified, identity), 'u');
  assert.equal(resolveVerifiedTelegramProductionSession(verified, telegramIdentityFingerprint('other')), null);
});
test('AI budget requires all explicit limits and Redis', () => {
  assert.equal(aiCostPolicy({ GPOINT_AI_COST_CONTROL: 'true' }).valid, false);
  const financial = { REDIS_URL: 'redis://localhost', GPOINT_AI_COST_CONTROL: 'true', GPOINT_AI_DAILY_USER_BUDGET_MICROUSD: '100', GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD: '1000', GPOINT_AI_MAX_REQUEST_MICROUSD: '10', GPOINT_AI_USER_CONCURRENCY: '1' };
  assert.equal(aiCostPolicy(financial).valid, true);
  assert.equal(aiCostPolicy({ ...financial, GPOINT_AI_DAILY_REQUEST_LIMIT: 'invalid' }).valid, false);
  assert.equal(aiCostPolicy({ REDIS_URL: 'redis://localhost', GPOINT_AI_COST_CONTROL: 'true',
    GPOINT_AI_DAILY_REQUEST_LIMIT: '10', GPOINT_AI_DAILY_USER_BUDGET_MICROUSD: '100',
    GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD: '1000', GPOINT_AI_MAX_REQUEST_MICROUSD: '10',
    GPOINT_AI_USER_CONCURRENCY: '1' }).valid, true);
});

test('Plus and Pro plans exist and production price is capped at the reference', () => {
  assert.equal(purchasablePlan(PLUS_PLAN), true);
  assert.equal(purchasablePlan(PRO_PLAN), true);
  assert.deepEqual(subscriptionPlans[PRO_PLAN].capabilities, ['ai-conversations']);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '240' }).price, 240);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '499' }).price, 499);
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '500' }).price, null);
});

test('existing-user transition requires an explicit valid UTC approval', () => {
  assert.equal(approvedTransitionTime(env), null);
  assert.equal(approvedTransitionTime({ ...env, GPOINT_EXISTING_TRANSITION_APPROVED: 'true', GPOINT_EXISTING_TRANSITION_AT: '2026-02-31T00:00:00.000Z' }), null);
  assert.equal(approvedTransitionTime({ ...env, GPOINT_EXISTING_TRANSITION_APPROVED: 'true', GPOINT_EXISTING_TRANSITION_AT: '2026-12-17T00:00:00.000Z' })?.toISOString(), '2026-12-17T00:00:00.000Z');
});

test('order authorization binds environment and bot identity', () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, env);
    const binding = { authorizationEnvironment: 'production', authorizationBotFingerprint: telegramIdentityFingerprint('test-token') };
    assert.equal(authorizedOrder(binding), true);
    assert.equal(authorizedOrder({ ...binding, authorizationEnvironment: 'test' }), false);
    assert.equal(authorizedOrder({ ...binding, authorizationBotFingerprint: telegramIdentityFingerprint('other') }), false);
    assert.equal(authorizedOrder({ authorizationEnvironment: null, authorizationBotFingerprint: null }), false);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test('payment help provides purchase terms and a configured support route', async () => {
  const { PaymentHelpController } = await import('../src/payment-help.js');
  const controller = new PaymentHelpController();
  const old = process.env.GPOINT_PAYMENT_SUPPORT_URL;
  try {
    delete process.env.GPOINT_PAYMENT_SUPPORT_URL;
    assert.match(controller.support(), /not configured/);
    process.env.GPOINT_PAYMENT_SUPPORT_URL = 'mailto:payments@example.org';
    assert.match(controller.support(), /mailto:payments@example.org/);
    assert.match(controller.terms(), /without automatic renewal/);
    assert.match(controller.terms(), /\/paysupport/);
  } finally {
    if (old === undefined) delete process.env.GPOINT_PAYMENT_SUPPORT_URL;
    else process.env.GPOINT_PAYMENT_SUPPORT_URL = old;
  }
});

test('payment help is publicly served as non-cached HTML', async () => {
  const { Module } = await import('@nestjs/common');
  const { NestFactory } = await import('@nestjs/core');
  const { FastifyAdapter } = await import('@nestjs/platform-fastify');
  const { PaymentHelpController } = await import('../src/payment-help.js');
  class HelpTestModule {}
  Module({ controllers: [PaymentHelpController] })(HelpTestModule);
  const adapter = new FastifyAdapter();
  const app = await NestFactory.create(HelpTestModule, adapter, { logger: false });
  try {
    await app.init();
    for (const path of ['terms', 'support']) {
      const response = await adapter.getInstance().inject({ method: 'GET', url: '/payment-help/' + path });
      assert.equal(response.statusCode, 200);
      assert.match(String(response.headers['content-type']), /text\/html/);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.match(response.body, /\/paysupport/);
    }
  } finally { await app.close(); }
});

test('public launch requires an exact UTC start', async () => {
  const { publicAccessStart } = await import('../src/monetization-environment.js');
  assert.equal(publicAccessStart({ GPOINT_PUBLIC_ACCESS_START_AT: '2026-02-31T00:00:00.000Z' }), null);
  assert.equal(publicAccessStart({ GPOINT_PUBLIC_ACCESS_START_AT: '2026-12-25T00:00:00.000Z' })?.toISOString(), '2026-12-25T00:00:00.000Z');
});
