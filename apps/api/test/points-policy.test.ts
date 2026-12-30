import test from 'node:test';
import assert from 'node:assert/strict';

test('Points policy uses UTC days and configured text cost', async () => {
  const modulePath = '../src/points-policy.js';
  const policy = await import(modulePath).catch(() => null);
  assert.ok(policy, 'Points policy must exist');
  assert.deepEqual(policy.POINTS_LIMITS, { free: 50, plus: 50, premium: 100 });
  assert.equal(policy.POINTS_COSTS.text, 1);
  assert.deepEqual(policy.pointsWindow(new Date('2026-12-25T23:59:59.999Z')), {
    dayKey: '2026-12-25', resetsAt: '2026-12-26T00:00:00.000Z',
  });
});

test('upgrading preserves usage and reserved points; downgrading cannot create points', async () => {
  const modulePath = '../src/points-policy.js';
  const policy = await import(modulePath).catch(() => null);
  assert.ok(policy, 'Points policy must exist');
  assert.equal(policy.pointsRemaining('plus', 45, 3), 2);
  assert.equal(policy.pointsRemaining('free', 70, 2), 0);
  assert.equal(policy.pointsRemaining('free', 0, 0), 50);
});

test('spend daily points first, then unexpired credits in expiry order', async () => {
  const modulePath = '../src/points-policy.js';
  const policy = await import(modulePath);
  const credits = [
    { id: 'later', remaining: 5, expiresAt: null },
    { id: 'expired', remaining: 90, expiresAt: new Date('2026-12-24T00:00:00Z') },
    { id: 'soon', remaining: 3, expiresAt: new Date('2026-12-26T00:00:00Z') },
  ];
  assert.deepEqual(policy.allocatePoints(2, 4, credits, new Date('2026-12-25T00:00:00Z')),
    { daily: 2, credits: [{ id: 'soon', amount: 2 }], missing: 0 });
});

test('public enforcement requires the approved Points policy and trial and paid entitlements', async () => {
  const { pointsPolicyApproved } = await import('../src/monetization-environment.js');
  const env = { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
    TELEGRAM_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic',
    GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
    GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true', GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z',
    GPOINT_POINTS_ENFORCEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true',
    GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true' };
  assert.equal(pointsPolicyApproved(env), true);
  assert.equal(pointsPolicyApproved({ ...env, GPOINT_TRIAL_TRACKING: 'false' }), false);
  assert.equal(pointsPolicyApproved({ ...env, GPOINT_PREMIUM_ENFORCEMENT: 'false' }), false);
  assert.equal(pointsPolicyApproved({ ...env, GPOINT_PREMIUM_ENTITLEMENT: 'false' }), false);
});

test('settling a confirmed ghost releases daily and extra Points only once', async () => {
  const { settlePoints } = await import('../src/points-store.js');
  const row = { status: 'RESERVED', leaseToken: 'lease', dayKey: '2026-12-29', dailyAmount: 1,
    allocations: [{ id: 'credit', amount: 2 }] };
  let dailyReserved = 1, creditRemaining = 3, writes = 0;
  const tx = {
    async $queryRaw(parts: TemplateStringsArray) {
      return parts.join('').includes('FROM "User"') ? [{ id: 'user' }] : [row];
    },
    async $executeRaw(parts: TemplateStringsArray, ...values: unknown[]) {
      const sql = parts.join('');
      writes++;
      if (sql.includes('UPDATE "PointsDay"')) dailyReserved -= Number(values[0]);
      else if (sql.includes('UPDATE "PointsCredit"')) creditRemaining += Number(values[0]);
      else if (sql.includes('UPDATE "PointsReservation"')) row.status = String(values[0]);
      else throw Error('Unexpected SQL');
      return 1;
    },
  };
  const db = { async $transaction<T>(fn: (arg: typeof tx) => Promise<T>) { return fn(tx); } };
  const cast = db as unknown as Parameters<typeof settlePoints>[0];
  assert.equal(await settlePoints(cast, 'user', 'message', { releaseToken: 'wrong' }), false);
  assert.equal(await settlePoints(cast, 'user', 'message', { releaseToken: 'lease' }), true);
  assert.equal(await settlePoints(cast, 'user', 'message', { releaseToken: 'lease' }), false);
  assert.equal(row.status, 'RELEASED');
  assert.equal(dailyReserved, 0);
  assert.equal(creditRemaining, 5);
  assert.equal(writes, 3);
});

test('a dispatched reservation cannot be reissued on retry', async () => {
  const { reservePoints } = await import('../src/points-store.js');
  const now = new Date('2026-12-29T12:00:00Z');
  const row = { status: 'RELEASED', creatorId: 'creator', payloadHash: 'hash', leaseToken: null as string | null,
    leaseUntil: null as Date | null, sessionId: 'session', erosUserId: 'eros-user' };
  const tx = {
    async $queryRaw(parts: TemplateStringsArray) {
      return parts.join('').includes('FROM "User"') ? [{ id: 'user' }] : [row];
    },
    async $executeRaw() { throw Error('A retry must not reserve again'); },
  };
  const db = { async $transaction<T>(fn: (arg: typeof tx) => Promise<T>) { return fn(tx); } };
  const cast = db as unknown as Parameters<typeof reservePoints>[0];
  const input = { userId: 'user', creatorId: 'creator', clientMessageId: 'message', payloadHash: 'hash' };
  assert.equal((await reservePoints(cast, input, now)).kind, 'reconcile');
  row.status = 'RESERVED'; row.leaseToken = 'lease'; row.leaseUntil = new Date(now.getTime() - 1);
  assert.equal((await reservePoints(cast, input, now)).kind, 'reconcile');
  row.leaseUntil = new Date(now.getTime() + 1);
  assert.equal((await reservePoints(cast, input, now)).kind, 'pending');
  assert.equal((await reservePoints(cast, { ...input, payloadHash: 'other' }, now)).kind, 'conflict');
});
