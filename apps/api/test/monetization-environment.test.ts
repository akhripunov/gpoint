import test from 'node:test';
import assert from 'node:assert/strict';
import { productionMonetizationConfigured, productionPilotAllowed, telegramIdentityFingerprint } from '../src/monetization-environment.js';
import { premiumFlags } from '../src/premium-subscription.js';
import { referralFlags } from '../src/user-referral-policy.js';
import { createSession, createVerifiedTelegramProductionSession, resolveVerifiedTelegramProductionSession } from '../src/session.js';
import { aiCostPolicy } from '../src/ai-cost-control.js';

const env = { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production', TELEGRAM_BOT_TOKEN: 'test-token',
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
  assert.equal(premiumFlags({ ...env, GPOINT_PREMIUM_PRICE_STARS: '100', GPOINT_MONETIZATION_PAYMENTS_APPROVED: 'true' }).purchase, true);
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
  assert.equal(aiCostPolicy({ REDIS_URL: 'redis://localhost', GPOINT_AI_COST_CONTROL: 'true',
    GPOINT_AI_DAILY_REQUEST_LIMIT: '10', GPOINT_AI_DAILY_USER_BUDGET_MICROUSD: '100',
    GPOINT_AI_DAILY_GLOBAL_BUDGET_MICROUSD: '1000', GPOINT_AI_MAX_REQUEST_MICROUSD: '10',
    GPOINT_AI_USER_CONCURRENCY: '1' }).valid, true);
});
