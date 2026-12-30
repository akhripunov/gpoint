import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { attachPointsSession, pointsPayloadHash, pointsSnapshot, reservePoints, settlePoints } from '../src/points-store.js';
import { recoverPoints } from '../src/points-recovery.js';
import { PLUS_PLAN } from '../src/premium-plans.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
if (process.env.NODE_ENV !== 'test' || url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test'))
  throw Error('Dedicated local test database required');

test('daily and extra Points are atomic, idempotent, independent and tier-aware', async () => {
  const db = new PrismaClient();
  const now = new Date('2026-12-25T12:00:00Z');
  const user = await db.user.create({ data: { telegramUserId: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)) } });
  const input = (id = randomUUID(), creatorId = 'creator-a') => ({
    userId: user.id, clientMessageId: id, creatorId, payloadHash: pointsPayloadHash('synthetic'),
  });
  try {
    await db.$executeRaw`INSERT INTO "PointsDay" ("userId","dayKey",spent) VALUES (${user.id},'2026-12-25',48)`;
    const attempts = await Promise.all(Array.from({ length: 8 }, () => reservePoints(db, input(), now)));
    assert.equal(attempts.filter(x => x.kind === 'reserved').length, 2);
    assert.equal(attempts.filter(x => x.kind === 'limited').length, 6);
    const creditId = randomUUID();
    await db.$executeRaw`INSERT INTO "PointsCredit" (id,"userId",source,"sourceRef",amount,remaining,"expiresAt")
      VALUES (${creditId},${user.id},'test','grant',3,3,${new Date('2026-12-26T00:00:00Z')})`;
    const request = input();
    const first = await reservePoints(db, request, now);
    assert.equal(first.kind, 'reserved');
    assert.equal((await reservePoints(db, request, now)).kind, 'pending');
    assert.equal((await reservePoints(db, { ...request, creatorId: 'other' }, now)).kind, 'conflict');
    assert.equal((await pointsSnapshot(db, user.id, now)).extraRemaining, 2);
    if (first.kind !== 'reserved') throw Error('reservation missing');
    assert.equal(await settlePoints(db, user.id, request.clientMessageId, { releaseToken: first.token }), true);
    assert.equal(await settlePoints(db, user.id, request.clientMessageId, { releaseToken: first.token }), false);
    assert.equal((await pointsSnapshot(db, user.id, now)).extraRemaining, 3);
    const second = await reservePoints(db, request, now);
    assert.equal(second.kind, 'reserved');
    assert.equal(await settlePoints(db, user.id, request.clientMessageId, { responseId: 'reply' }), true);
    assert.equal((await reservePoints(db, request, now)).kind, 'replay');
    assert.equal((await pointsSnapshot(db, user.id, now)).extraRemaining, 2);
    const tomorrow = await pointsSnapshot(db, user.id, new Date('2026-12-26T00:00:00Z'));
    assert.equal(tomorrow.dailyRemaining, 50);
    assert.equal(tomorrow.extraRemaining, 0);

    const payment = await db.telegramStarsPayment.create({ data: { userId: user.id, payerTelegramUserId: user.telegramUserId,
      invoicePayload: randomUUID(), expectedAmountStars: 499, status: 'PAID' } });
    const subscription = await db.premiumSubscription.create({ data: { userId: user.id, invoicePayload: randomUUID(),
      planVersion: PLUS_PLAN, priceStars: 499, authorizationEnvironment: 'production', status: 'ACTIVE' } });
    const period = await db.premiumSubscriptionPeriod.create({ data: { subscriptionId: subscription.id, paymentId: payment.id,
      chargeId: randomUUID(), startsAt: new Date('2026-12-25T00:00:00Z'), endsAt: new Date('2026-12-30T00:00:00Z') } });
    const upgraded = await pointsSnapshot(db, user.id, now);
    assert.equal(upgraded.tier, 'plus');
    assert.equal(upgraded.dailyRemaining, 0);
    assert.equal(upgraded.extraRemaining, 2);
    await db.premiumSubscriptionPeriod.update({ where: { id: period.id }, data: { refundedAt: now } });
    assert.equal((await pointsSnapshot(db, user.id, now)).dailyRemaining, 0);
    await db.premiumSubscription.update({ where: { id: subscription.id }, data: { planVersion: 'gpoint-premium-monthly-v1', priceStars: 999 } });
    await db.premiumSubscriptionPeriod.update({ where: { id: period.id }, data: { refundedAt: null } });
    const premium = await pointsSnapshot(db, user.id, now);
    assert.equal(premium.tier, 'premium');
    assert.equal(premium.dailyRemaining, 50);
    assert.equal(premium.extraRemaining, 2);
    await db.premiumSubscriptionPeriod.delete({ where: { id: period.id } });
    await db.premiumSubscription.delete({ where: { id: subscription.id } });
    await db.telegramStarsPayment.delete({ where: { id: payment.id } });

    // A lost response is settled only from the matching upstream history.
    const recoveryRequest = input();
    const claim = await reservePoints(db, recoveryRequest, new Date('2026-12-26T12:00:00Z'));
    if (claim.kind !== 'reserved') throw Error('recovery reservation missing');
    await attachPointsSession(db, user.id, recoveryRequest.clientMessageId, claim.token, 'eros-user', 'session');
    await db.$executeRaw`UPDATE "PointsReservation" SET "leaseUntil" = '2000-01-01'
      WHERE "userId" = ${user.id} AND "clientMessageId" = ${recoveryRequest.clientMessageId}`;
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { NODE_ENV: 'production', GPOINT_MONETIZATION_ENV: 'production',
        TELEGRAM_BOT_TOKEN: 'synthetic', TELEGRAM_WEBHOOK_SECRET: 'synthetic',
        GPOINT_MONETIZATION_SCOPE: 'all', GPOINT_MONETIZATION_ALL_APPROVED: 'true',
        GPOINT_MONETIZATION_ENFORCEMENT_APPROVED: 'true', GPOINT_PUBLIC_ACCESS_START_AT: '2020-01-01T00:00:00.000Z',
        GPOINT_POINTS_ENFORCEMENT: 'true', GPOINT_TRIAL_TRACKING: 'true',
        GPOINT_PREMIUM_ENTITLEMENT: 'true', GPOINT_PREMIUM_ENFORCEMENT: 'true' });
      const history = { history: async () => ({ total: 2, messages: [
        { id: 'user', role: 'user', client_msg_id: recoveryRequest.clientMessageId, content: 'synthetic', sent_at: '2026-12-26T12:00:00Z' },
        { id: 'reply', role: 'assistant', content: 'synthetic reply', sent_at: '2026-12-26T12:00:01Z' },
      ] }) } as unknown as NonNullable<Parameters<typeof recoverPoints>[1]>;
      await recoverPoints(db, history);
      assert.equal((await reservePoints(db, recoveryRequest)).kind, 'replay');

      // A native ghost releases exactly once and cannot dispatch again on the same ID.
      const ghostRequest = input();
      const ghostClaim = await reservePoints(db, ghostRequest);
      if (ghostClaim.kind !== 'reserved') throw Error('ghost reservation missing');
      await attachPointsSession(db, user.id, ghostRequest.clientMessageId, ghostClaim.token, 'eros-user', 'session');
      await db.$executeRaw`UPDATE "PointsReservation" SET "leaseUntil" = '2000-01-01'
        WHERE "userId" = ${user.id} AND "clientMessageId" = ${ghostRequest.clientMessageId}`;
      const ghostHistory = { history: async () => ({ total: 1, messages: [{
        id: 'user', role: 'user', client_msg_id: ghostRequest.clientMessageId, content: 'synthetic',
        sent_at: new Date().toISOString(), turn: { status: 'ghosted' },
      }] }) } as unknown as NonNullable<Parameters<typeof recoverPoints>[1]>;
      await recoverPoints(db, ghostHistory);
      const afterGhost = await pointsSnapshot(db, user.id);
      await recoverPoints(db, ghostHistory);
      assert.deepEqual(await pointsSnapshot(db, user.id), afterGhost);
      assert.equal(await settlePoints(db, user.id, ghostRequest.clientMessageId, { releaseToken: ghostClaim.token }), false);
      assert.equal((await reservePoints(db, ghostRequest)).kind, 'reconcile');

      // An unavailable upstream must leave the reservation untouched.
      const uncertain = input();
      const uncertainClaim = await reservePoints(db, uncertain);
      if (uncertainClaim.kind !== 'reserved') throw Error('uncertain reservation missing');
      await attachPointsSession(db, user.id, uncertain.clientMessageId, uncertainClaim.token, 'eros-user', 'session');
      await db.$executeRaw`UPDATE "PointsReservation" SET "leaseUntil" = '2000-01-01'
        WHERE "userId" = ${user.id} AND "clientMessageId" = ${uncertain.clientMessageId}`;
      const unavailable = { history: async () => { throw Error('network'); } } as unknown as NonNullable<Parameters<typeof recoverPoints>[1]>;
      await recoverPoints(db, unavailable);
      assert.equal((await reservePoints(db, uncertain)).kind, 'reconcile');
      assert.equal(await settlePoints(db, user.id, uncertain.clientMessageId, { releaseToken: uncertainClaim.token }), true);

    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  } finally {
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});
