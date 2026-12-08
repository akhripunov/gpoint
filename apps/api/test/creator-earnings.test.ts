import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createSession } from '../src/session.js';
import { buildCreatorEarningsSummary, creatorEarningsForSession } from '../src/creator-earnings.js';
import { telegramStarsCreatorEarningsAvailability } from '../src/telegram-stars.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

test('owned creator receives an unavailable, disabled and non-financial Earnings summary', async () => {
  const calls: unknown[] = [];
  const db = { creatorOwner: { findFirst: async (args: unknown) => { calls.push(args); return { creatorId: 'creator-owned' }; } } };
  const token = createSession('owner-user');
  const response = await creatorEarningsForSession(`Bearer ${token}`, db);
  assert.deepEqual(calls, [{ where: { userId: 'owner-user', role: 'OWNER', creator: { profile: { isTestPersona: false } } }, select: { creatorId: true } }]);
  assert.deepEqual(response, {
    creatorId: 'creator-owned', screenStatus: 'ready',
    accounting: { status: 'unavailable', unit: 'XTR', thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' },
    payments: { status: 'disabled', unit: 'XTR' },
    sources: { conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' },
  });
  assert.equal(JSON.stringify(response).includes('charge'), false);
  assert.equal(JSON.stringify(response).includes('payer'), false);
});

test('anonymous sessions are rejected before ownership lookup', async () => {
  let lookups = 0;
  const db = { creatorOwner: { findFirst: async () => { lookups += 1; return null; } } };
  await assert.rejects(creatorEarningsForSession(undefined, db), UnauthorizedException);
  assert.equal(lookups, 0);
});

test('ordinary and cross-creator accounts cannot resolve creator Earnings', async () => {
  const db = { creatorOwner: { findFirst: async () => null } };
  for (const userId of ['ordinary-user', 'owner-of-another-creator']) {
    const token = createSession(userId);
    await assert.rejects(creatorEarningsForSession(token, db), NotFoundException);
  }
});

test('Stars test/payment journal availability never becomes creator income', () => {
  assert.deepEqual(telegramStarsCreatorEarningsAvailability(), { paymentsEnabled: false, creatorAccountingAvailable: false, unit: 'XTR' });
  const summary = buildCreatorEarningsSummary('creator-owned', telegramStarsCreatorEarningsAvailability());
  assert.equal(summary.accounting.thisMonthStars, null);
  assert.equal(summary.accounting.lifetimeStars, null);
  assert.equal(summary.accounting.withdrawableStars, null);
  assert.equal(summary.payments.status, 'disabled');
});

test('Earnings API never queries or serializes Telegram Stars payment journal data', async () => {
  const source = await readFile(join(repoRoot, 'apps', 'api', 'src', 'creator-earnings.ts'), 'utf8');
  assert.match(source, /@Get\('me\/earnings'\)/);
  assert.match(source, /creatorOwner\.findFirst/);
  assert.doesNotMatch(source, /telegramStarsPayment|StarsPayment|invoicePayload|telegramPaymentChargeId|payerTelegramUserId/);
});
