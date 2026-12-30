import { createHash, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { allocatePoints, POINTS_COSTS, POINTS_LIMITS, pointsRemaining, pointsWindow, type CreditAllocation, type PointsCredit, type PointsTier } from './points-policy.js';
import { PLUS_PLAN, PREMIUM_TIER_PLAN, PRO_PLAN } from './premium-plans.js';

type Tx = Prisma.TransactionClient;
type Reservation = { dayKey: string; dailyAmount: number; allocations: CreditAllocation[]; status: string; creatorId: string; payloadHash: string; leaseToken: string | null; leaseUntil: Date | null; responseId: string | null; sessionId: string | null; erosUserId: string | null };
export const pointsPayloadHash = (text: string) => createHash('sha256').update(text).digest('hex');
async function lockUser(tx: Tx, userId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
  if (!rows.length) throw Error('POINTS_USER_MISSING');
}
async function tierAt(tx: Tx, userId: string, now: Date): Promise<PointsTier> {
  const paid = await tx.premiumSubscriptionPeriod.findFirst({ where: {
    subscription: { userId, authorizationEnvironment: 'production', planVersion: { in: [PLUS_PLAN, PREMIUM_TIER_PLAN, PRO_PLAN] } },
    refundedAt: null, startsAt: { lte: now }, endsAt: { gt: now },
  }, select: { subscription: { select: { planVersion: true } } } });
  // Historical Pro obligations retain their previous 100-Point allowance.
  return !paid ? 'free' : paid.subscription.planVersion === PLUS_PLAN ? 'plus' : 'premium';
}
async function reservation(tx: Tx, userId: string, id: string) {
  const rows = await tx.$queryRaw<Reservation[]>`SELECT "dayKey", "dailyAmount", allocations, status, "creatorId", "payloadHash", "leaseToken", "leaseUntil", "responseId", "sessionId", "erosUserId"
    FROM "PointsReservation" WHERE "userId" = ${userId} AND "clientMessageId" = ${id}`;
  return rows[0] ?? null;
}
async function balances(tx: Tx, userId: string, now: Date) {
  const { dayKey, resetsAt } = pointsWindow(now);
  const tier = await tierAt(tx, userId, now);
  const days = await tx.$queryRaw<{ spent: number; reserved: number }[]>`SELECT spent, reserved FROM "PointsDay" WHERE "userId" = ${userId} AND "dayKey" = ${dayKey}`;
  const credits = await tx.$queryRaw<PointsCredit[]>`SELECT id, remaining, "expiresAt" FROM "PointsCredit" WHERE "userId" = ${userId}
    AND remaining > 0 AND ("expiresAt" IS NULL OR "expiresAt" > ${now})`;
  const daily = pointsRemaining(tier, days[0]?.spent ?? 0, days[0]?.reserved ?? 0);
  const extra = credits.reduce((sum, c) => sum + c.remaining, 0);
  return { dayKey, credits, snapshot: { tier, dailyLimit: POINTS_LIMITS[tier], dailyRemaining: daily, extraRemaining: extra, remaining: daily + extra, resetsAt } };
}
export async function pointsSnapshot(db: PrismaClient, userId: string, now = new Date()) {
  return db.$transaction(async tx => (await balances(tx, userId, now)).snapshot);
}
export async function reservePoints(db: PrismaClient, input: { userId: string; clientMessageId: string; creatorId: string; payloadHash: string }, now = new Date()) {
  return db.$transaction(async tx => {
    const { userId, clientMessageId, creatorId, payloadHash } = input;
    await lockUser(tx, userId);
    const existing = await reservation(tx, userId, clientMessageId);
    if (existing && (existing.creatorId !== creatorId || existing.payloadHash !== payloadHash)) return { kind: 'conflict' as const };
    if (existing?.status === 'COMMITTED') return { kind: 'replay' as const };
    if (existing?.status === 'RESERVED' && existing.leaseUntil && existing.leaseUntil > now) return { kind: 'pending' as const };
    // A dispatched turn must be reconciled before any retry can dispatch again.
    if (existing && ['RESERVED', 'RELEASED'].includes(existing.status) && existing.sessionId && existing.erosUserId) {
      return { kind: 'reconcile' as const, status: existing.status, token: existing.leaseToken,
        sessionId: existing.sessionId, erosUserId: existing.erosUserId };
    }
    const token = randomUUID(), leaseUntil = new Date(now.getTime() + 15 * 60_000);
    if (existing?.status === 'RESERVED') {
      await tx.$executeRaw`UPDATE "PointsReservation" SET "leaseToken" = ${token}, "leaseUntil" = ${leaseUntil}, "updatedAt" = ${now}
        WHERE "userId" = ${userId} AND "clientMessageId" = ${clientMessageId}`;
      return { kind: 'reserved' as const, token };
    }
    const { dayKey, credits, snapshot } = await balances(tx, userId, now);
    const allocation = allocatePoints(snapshot.dailyRemaining, POINTS_COSTS.text, credits, now);
    if (allocation.missing) return { kind: 'limited' as const };
    await tx.$executeRaw`INSERT INTO "PointsDay" ("userId", "dayKey", reserved) VALUES (${userId}, ${dayKey}, ${allocation.daily})
      ON CONFLICT ("userId", "dayKey") DO UPDATE SET reserved = "PointsDay".reserved + EXCLUDED.reserved`;
    for (const credit of allocation.credits) {
      const changed = await tx.$executeRaw`UPDATE "PointsCredit" SET remaining = remaining - ${credit.amount}
        WHERE id = ${credit.id} AND "userId" = ${userId} AND remaining >= ${credit.amount}`;
      if (changed !== 1) throw Error('POINTS_CREDIT_CHANGED');
    }
    const json = JSON.stringify(allocation.credits);
    await tx.$executeRaw`INSERT INTO "PointsReservation" ("userId", "clientMessageId", "creatorId", "payloadHash", "dayKey", "dailyAmount", allocations, status, "leaseToken", "leaseUntil", "updatedAt")
      VALUES (${userId}, ${clientMessageId}, ${creatorId}, ${payloadHash}, ${dayKey}, ${allocation.daily}, ${json}::jsonb, 'RESERVED', ${token}, ${leaseUntil}, ${now})
      ON CONFLICT ("userId", "clientMessageId") DO UPDATE SET "dayKey" = EXCLUDED."dayKey", "dailyAmount" = EXCLUDED."dailyAmount",
      allocations = EXCLUDED.allocations, status = 'RESERVED', "leaseToken" = EXCLUDED."leaseToken", "leaseUntil" = EXCLUDED."leaseUntil",
      "sessionId" = NULL, "erosUserId" = NULL, "responseId" = NULL, "updatedAt" = EXCLUDED."updatedAt"`;
    return { kind: 'reserved' as const, token };
  }, { timeout: 15000 });
}
export async function attachPointsSession(db: PrismaClient, userId: string, id: string, token: string, erosUserId: string, sessionId: string) {
  const changed = await db.$executeRaw`UPDATE "PointsReservation" SET "erosUserId" = ${erosUserId}, "sessionId" = ${sessionId}, "updatedAt" = NOW()
    WHERE "userId" = ${userId} AND "clientMessageId" = ${id} AND "leaseToken" = ${token} AND status = 'RESERVED'`;
  if (changed !== 1) throw Error('POINTS_LEASE_LOST');
}
export async function pointsReplay(db: PrismaClient, userId: string, id: string) {
  const rows = await db.$queryRaw<{ erosUserId: string | null; sessionId: string | null; responseId: string | null }[]>`SELECT "erosUserId", "sessionId", "responseId"
    FROM "PointsReservation" WHERE "userId" = ${userId} AND "clientMessageId" = ${id} AND status = 'COMMITTED'`;
  return rows[0] ?? null;
}
export async function settlePoints(db: PrismaClient, userId: string, id: string, result: { responseId: string } | { releaseToken: string }) {
  return db.$transaction(async tx => {
    await lockUser(tx, userId);
    const row = await reservation(tx, userId, id);
    if (!row || row.status !== 'RESERVED') return false;
    if ('releaseToken' in result && row.leaseToken !== result.releaseToken) return false;
    if ('responseId' in result) {
      await tx.$executeRaw`UPDATE "PointsDay" SET reserved = reserved - ${row.dailyAmount}, spent = spent + ${row.dailyAmount}
        WHERE "userId" = ${userId} AND "dayKey" = ${row.dayKey}`;
    } else {
      await tx.$executeRaw`UPDATE "PointsDay" SET reserved = reserved - ${row.dailyAmount}
        WHERE "userId" = ${userId} AND "dayKey" = ${row.dayKey}`;
      for (const credit of row.allocations) {
        await tx.$executeRaw`UPDATE "PointsCredit" SET remaining = remaining + ${credit.amount}
          WHERE id = ${credit.id} AND "userId" = ${userId}`;
      }
    }
    await tx.$executeRaw`UPDATE "PointsReservation" SET status = ${'responseId' in result ? 'COMMITTED' : 'RELEASED'},
      "responseId" = ${'responseId' in result ? result.responseId : null}, "leaseUntil" = NULL, "leaseToken" = NULL, "updatedAt" = NOW()
      WHERE "userId" = ${userId} AND "clientMessageId" = ${id}`;
    return true;
  });
}
