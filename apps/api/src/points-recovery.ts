import { PrismaClient } from '@prisma/client';
import { createErosEngineClient, confirmedErosGhost, type ErosHistoryMessage } from './eros-adapter.js';
import { completedReferralExchange } from './user-referral.js';
import { pointsPolicyApproved } from './points-policy.js';
import { settlePoints } from './points-store.js';

// A confirmed ghost has no reply to qualify for referral or revenue accounting.
export async function discardGhostedExchangeIntents(db: PrismaClient, userId: string, creatorId: string, sessionId: string, clientMessageId: string) {
  const results = await Promise.allSettled([
    db.referralExchangeIntent.deleteMany({ where: { userId, sessionId, clientMessageId } }),
    db.creatorRevenueIntent.deleteMany({ where: { userId, creatorId, sessionId, clientMessageId } }),
  ]);
  if (results.some(result => result.status === 'rejected')) console.warn('GHOST_INTENT_CLEANUP_PENDING');
}

export async function recoverPoints(db: PrismaClient, eros = createErosEngineClient()) {
  if (!pointsPolicyApproved() || !eros) return;
  const rows = await db.$queryRaw<{ userId: string; creatorId: string; clientMessageId: string; erosUserId: string | null; sessionId: string | null; leaseToken: string | null; createdAt: Date }[]>`SELECT
    "userId", "creatorId", "clientMessageId", "erosUserId", "sessionId", "leaseToken", "createdAt" FROM "PointsReservation"
    WHERE status = 'RESERVED' AND "leaseUntil" < NOW() ORDER BY "updatedAt" ASC LIMIT 100`;
  for (const row of rows) {
    try {
      if (!row.sessionId || !row.erosUserId) {
        // A send cannot start until its session has been persisted.
        if (row.leaseToken) await settlePoints(db, row.userId, row.clientMessageId, { releaseToken: row.leaseToken });
        continue;
      }
      if (row.leaseToken && await confirmedErosGhost(eros, row.erosUserId, row.sessionId, row.clientMessageId)) {
        if (await settlePoints(db, row.userId, row.clientMessageId, { releaseToken: row.leaseToken }))
          await discardGhostedExchangeIntents(db, row.userId, row.creatorId, row.sessionId, row.clientMessageId);
        continue;
      }
      let before: string | undefined, next: ErosHistoryMessage | undefined;
      for (let page = 0; page < 20; page++) {
        const history = await eros.history(row.erosUserId, row.sessionId, 50, before);
        const match = completedReferralExchange(next ? [...history.messages, next] : history.messages, row.clientMessageId);
        if (match) {
          await settlePoints(db, row.userId, row.clientMessageId, { responseId: match.responseId });
          break;
        }
        const first = history.messages[0];
        if (!first || history.messages.length < 50 || first.id === before ||
            Date.parse(first.sent_at) < row.createdAt.getTime() - 60_000) break;
        before = first.id; next = first;
      }
      // Absence from history is not proof of failure. Retain the reservation
      // until an authoritative response or a same-ID retry resolves it.
    } catch { console.warn('POINTS_RECOVERY_PENDING'); }
    finally {
      await db.$executeRaw`UPDATE "PointsReservation" SET "updatedAt" = NOW()
        WHERE "userId" = ${row.userId} AND "clientMessageId" = ${row.clientMessageId} AND status = 'RESERVED'`;
    }
  }
}
