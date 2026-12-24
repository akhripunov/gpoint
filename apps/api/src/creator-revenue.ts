import { Prisma, PrismaClient } from '@prisma/client';
import { productionMonetizationConfigured } from './monetization-environment.js';
import { completedReferralExchange } from './user-referral.js';
import { createErosEngineClient, type ErosHistoryMessage } from './eros-adapter.js';

const NANO = 1_000_000_000n;
export function revenueStart(env: NodeJS.ProcessEnv = process.env): Date | null {
  const raw = env.GPOINT_CREATOR_REVENUE_START_AT ?? '';
  const date = new Date(raw);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(raw) && Number.isFinite(date.getTime()) && date.toISOString() === raw ? date : null;
}
export const revenueEnabled = (env: NodeJS.ProcessEnv = process.env) => env.GPOINT_CREATOR_REVENUE_ACCOUNTING === 'true' && !!revenueStart(env);
const serial = async <T>(db: PrismaClient, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
  for (let i=0;;i++) {
    try { return await db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 }); }
    catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || !['P2034','P2002'].includes(e.code) || i >= 10) throw e;
      await new Promise(resolve => setTimeout(resolve, (i+1)*7));
    }
  }
};
// Largest remainder, in nanostars, with stable creator-ID tie breaking.
export function distributeRevenue(received: bigint, weights: { creatorId: string; count: number }[]) {
  if (received < 0n || weights.some(w => !w.creatorId || !Number.isSafeInteger(w.count) || w.count <= 0) ||
      new Set(weights.map(w => w.creatorId)).size !== weights.length) throw Error('INVALID_REVENUE');
  const pool = received / 5n, platform = received - pool;
  const total = weights.reduce((n,w) => n + BigInt(w.count), 0n);
  if (!total) return { platform, pool, unallocated: pool, creators: [] as { creatorId: string; amount: bigint }[] };
  const rows = weights.map(w => ({ creatorId: w.creatorId, amount: pool*BigInt(w.count)/total, remainder: pool*BigInt(w.count)%total }));
  let left = pool - rows.reduce((n,r) => n+r.amount,0n);
  rows.sort((a,b) => a.remainder === b.remainder ? (a.creatorId < b.creatorId ? -1 : 1) : a.remainder > b.remainder ? -1 : 1);
  for (const row of rows) if (left > 0n) { row.amount++; left--; }
  return { platform, pool, unallocated: 0n, creators: rows.map(({creatorId,amount}) => ({creatorId,amount})) };
}
const event = (periodId: string, key: string, kind: string, amountNano: bigint, recipientId?: string, reversesKey?: string) =>
  ({ periodId, sourceKey: `${periodId}:${key}`, kind, amountStars: 0, amountNano, recipientId, reversesKey, createdAt: new Date() });
// Called only for a verified bot transaction after matching the bound order.
export async function recordRevenueReceipt(db: PrismaClient, periodId: string, amountStars: number, nano: number, affiliateNano: bigint) {
  if (!Number.isSafeInteger(amountStars) || amountStars <= 0 || !Number.isSafeInteger(nano) || nano !== 0 || affiliateNano !== 0n) throw Error('INVALID_RECEIPT');
  const amount = BigInt(amountStars)*NANO + BigInt(nano) - affiliateNano;
  if (amount < 0n) throw Error('INVALID_RECEIPT');
  if (!revenueEnabled()) throw Error('REVENUE_DISABLED');
  return serial(db, async tx => {
    const period = await tx.premiumSubscriptionPeriod.findUniqueOrThrow({ where: { id: periodId }, include: { subscription: true } });
    if (amountStars !== period.subscription.priceStars) throw Error('RECEIPT_MISMATCH');
    if (period.startsAt < revenueStart()!) return;
    const key = `${periodId}:receipt`;
    const existing = await tx.premiumFinancialEvent.findUnique({ where: { sourceKey: key } });
    if (existing) { if (existing.amountNano !== amount) throw Error('RECEIPT_MISMATCH'); return; }
    await tx.premiumFinancialEvent.create({ data: event(periodId,'receipt','RECEIPT',amount) });
    if (period.refundedAt) await tx.premiumFinancialEvent.create({ data: event(periodId,'receipt:reverse','RECEIPT_REVERSAL',-amount,undefined,key) });
  });
}
// Caller has verified a real Telegram session and excludes synthetic identities.
export async function stageRevenueExchange(db: PrismaClient, userId: string, creatorId: string, sessionId: string, clientMessageId: string, now = new Date()) {
  if (!revenueEnabled()) return false;
  const user = await db.user.findUnique({ where: { id: userId }, select: { telegramUsername: true, telegramUserId: true, codexTestSubscribers: { select: { id: true }, take: 1 } } });
  if (!user || user.codexTestSubscribers.length > 0 || /^eros_test_/i.test(user.telegramUsername ?? '') ||
      [process.env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS, process.env.GPOINT_CREATOR_REVENUE_EXCLUDED_USER_IDS].filter(Boolean).join(',').split(',').map(s => s.trim()).includes(user.telegramUserId.toString())) return false;
  const period = await db.premiumSubscriptionPeriod.findFirst({ where: { subscription: { userId, ...(productionMonetizationConfigured() ? { authorizationEnvironment: 'production' } : {}) }, refundedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { id: true } });
  if (!period || !await db.premiumSubscriptionPeriod.findFirst({ where: { id: period.id, startsAt: { gte: revenueStart()! } }, select: { id: true } })) return false;
  await db.creatorRevenueIntent.upsert({ where: { userId_clientMessageId: { userId, clientMessageId } }, create: { userId, creatorId, sessionId, clientMessageId }, update: {} });
  return true;
}
export async function completeRevenueExchange(db: PrismaClient, userId: string, creatorId: string, sessionId: string, clientMessageId: string, responseId: string, completedAt: Date) {
  return serial(db, async tx => {
    const intent = await tx.creatorRevenueIntent.findUnique({ where: { userId_clientMessageId: { userId, clientMessageId } } });
    if (!intent || intent.creatorId !== creatorId || intent.sessionId !== sessionId || !/^[A-Za-z0-9_-]{1,64}$/.test(responseId)) return;
    const period = await tx.premiumSubscriptionPeriod.findFirst({ where: { subscription: { userId, ...(productionMonetizationConfigured() ? { authorizationEnvironment: 'production' } : {}) }, refundedAt: null, startsAt: { gte: revenueStart() ?? new Date(8640000000000000), lte: completedAt }, endsAt: { gt: completedAt } } });
    if (!period) { await tx.creatorRevenueIntent.delete({ where: { id: intent.id } }); return; }
    const closed = await tx.premiumFinancialEvent.findUnique({ where: { sourceKey: `${period.id}:close` } });
    if (closed) throw Error('REVENUE_PERIOD_CLOSED_REVIEW_REQUIRED');
    await tx.creatorRevenueActivity.createMany({ data: [{ userId, creatorId, sessionId, clientMessageId, responseId, completedAt, periodId: period.id }], skipDuplicates: true });
    await tx.creatorRevenueIntent.delete({ where: { id: intent.id } });
  });
}
// Explicit close after period end, receipt reconciliation and intent recovery.
export async function closeRevenuePeriod(db: PrismaClient, periodId: string, now = new Date()) {
  if (!revenueEnabled()) throw Error('REVENUE_DISABLED');
  return serial(db, async tx => {
    const period = await tx.premiumSubscriptionPeriod.findUniqueOrThrow({ where: { id: periodId }, include: { subscription: true } });
    if (await tx.premiumFinancialEvent.findUnique({ where: { sourceKey: `${periodId}:close` } })) return 'DUPLICATE';
    if (period.startsAt < revenueStart()!) throw Error('PERIOD_BEFORE_TRACKING');
    if (period.endsAt > now) throw Error('PERIOD_NOT_ENDED');
    const receipt = await tx.premiumFinancialEvent.findUnique({ where: { sourceKey: `${periodId}:receipt` } });
    if (!receipt || receipt.amountNano === null || period.refundedAt) throw Error('RECEIPT_UNAVAILABLE_OR_REFUNDED');
    if (await tx.creatorRevenueIntent.count({ where: { userId: period.subscription.userId, createdAt: { gte: period.startsAt, lt: period.endsAt } } })) throw Error('PENDING_REVENUE_INTENTS');
    const counts = await tx.creatorRevenueActivity.groupBy({ by: ['creatorId'], where: { periodId }, _count: { _all: true } });
    const split = distributeRevenue(receipt.amountNano, counts.map(c => ({ creatorId: c.creatorId, count: c._count._all })));
    await tx.premiumFinancialEvent.createMany({ data: [event(periodId,'platform','PLATFORM_CREDIT',split.platform),
      ...(split.unallocated ? [event(periodId,'unallocated','UNALLOCATED',split.unallocated)] : []),
      ...split.creators.filter(c => c.amount > 0n).map(c => event(periodId,'creator:'+c.creatorId,'CREATOR_CREDIT',c.amount,c.creatorId)),
      event(periodId,'close','CLOSE',0n)] });
    return 'CLOSED';
  });
}
// Called inside the same serializable transaction as the existing refund event.
export async function reverseRevenuePeriod(tx: Prisma.TransactionClient, periodId: string) {
  const rows = await tx.premiumFinancialEvent.findMany({ where: { periodId, kind: { in: ['RECEIPT','PLATFORM_CREDIT','CREATOR_CREDIT','UNALLOCATED'] } } });
  for (const row of rows) {
    if (row.amountNano === null) throw Error('INVALID_LEDGER');
    const kind = row.kind === 'RECEIPT' ? 'RECEIPT_REVERSAL' : row.kind === 'PLATFORM_CREDIT' ? 'PLATFORM_REVERSAL' : row.kind === 'CREATOR_CREDIT' ? 'CREATOR_REVERSAL' : 'UNALLOCATED_REVERSAL';
    const sourceKey = `${row.sourceKey}:reverse`;
    if (!await tx.premiumFinancialEvent.findUnique({ where: { sourceKey } }))
      await tx.premiumFinancialEvent.create({ data: { ...event(periodId,'unused',kind,-row.amountNano,row.recipientId ?? undefined,row.sourceKey), sourceKey } });
  }
}
export async function recoverRevenueIntents(db: PrismaClient, historyClient: Pick<NonNullable<ReturnType<typeof createErosEngineClient>>, 'history'> | null = createErosEngineClient()) {
  if (!revenueEnabled() || !historyClient) return;
  const intents = await db.creatorRevenueIntent.findMany({ orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }], take: 100 });
  for (const intent of intents) {
    try {
      const identity = await import('./eros-adapter.js');
      const mapped = identity.erosIdentityFor({ userId: intent.userId, creatorId: intent.creatorId });
      let before: string | undefined, next: ErosHistoryMessage | undefined;
      for (let page=0;page<20;page++) {
        const history = await historyClient.history(mapped.userId, intent.sessionId, 50, before);
        const match = completedReferralExchange(next ? [...history.messages,next] : history.messages, intent.clientMessageId);
        if (match) { await completeRevenueExchange(db,intent.userId,intent.creatorId,intent.sessionId,intent.clientMessageId,match.responseId,match.completedAt); break; }
        const first = history.messages[0];
        if (!first || history.messages.length < 50 || first.id === before || Date.parse(first.sent_at) < intent.createdAt.getTime()-60000) break;
        before = first.id; next = first;
      }
    } catch { console.warn('CREATOR_REVENUE_RECOVERY_FAILED'); }
    finally { await db.creatorRevenueIntent.updateMany({ where: { id: intent.id }, data: { lastCheckedAt: new Date() } }); }
  }
}

export function formatNanoStars(value: string) {
  const n = BigInt(value), sign = n < 0n ? '-' : '', a = n < 0n ? -n : n;
  const fraction = (a % NANO).toString().padStart(9,'0').replace(/0+$/, '');
  return sign + (a / NANO).toString() + (fraction ? '.' + fraction : '');
}
export async function creatorRevenueSummary(db: PrismaClient, creatorId: string, now = new Date()) {
  const entries = await db.premiumFinancialEvent.findMany({ where: { recipientId: creatorId,
    kind: { in: ['CREATOR_CREDIT','CREATOR_REVERSAL'] }, ...(productionMonetizationConfigured() ? { period: { subscription: { authorizationEnvironment: 'production' } } } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const confirmed = entries.filter(e => e.kind === 'CREATOR_CREDIT').reduce((n,e) => n+(e.amountNano ?? 0n),0n);
  const adjustments = entries.filter(e => e.kind === 'CREATOR_REVERSAL').reduce((n,e) => n+(e.amountNano ?? 0n),0n);
  const periods = await db.premiumSubscriptionPeriod.findMany({ where: { startsAt: { lte: now }, endsAt: { gt: now }, refundedAt: null,
     ...(productionMonetizationConfigured() ? { subscription: { authorizationEnvironment: 'production' } } : {}),
    revenueActivity: { some: { creatorId } }, events: { none: { kind: 'CLOSE' } } },
    include: { events: { where: { kind: 'RECEIPT' } }, revenueActivity: { select: { creatorId: true } } } });
  let estimated = 0n, missingReceipt = false;
  for (const p of periods) {
    const counts = new Map<string,number>();
    for (const a of p.revenueActivity) counts.set(a.creatorId,(counts.get(a.creatorId) ?? 0)+1);
    const receipt = p.events[0]?.amountNano;
    if (receipt == null) { missingReceipt = true; continue; }
    const split = distributeRevenue(receipt,[...counts].map(([creatorId,count]) => ({creatorId,count})));
    estimated += split.creators.find(c => c.creatorId === creatorId)?.amount ?? 0n;
  }
  return { estimatedNanoStars: missingReceipt ? null : estimated.toString(), confirmedNanoStars: confirmed.toString(), adjustmentsNanoStars: adjustments.toString(),
    balanceNanoStars: (confirmed+adjustments).toString(), history: entries.slice(0,20).map(e => ({ periodId: e.periodId,
      kind: e.kind, amountNanoStars: (e.amountNano ?? 0n).toString(), occurredAt: e.createdAt.toISOString() })) };
}
