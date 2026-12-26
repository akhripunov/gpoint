import { BadRequestException, Controller, Get, Headers, NotFoundException, Query, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { productionMonetizationConfigured, productionPilotAllowed, telegramIdentityFingerprint } from './monetization-environment.js';
import { resolveVerifiedTelegramProductionSession, resolveVerifiedTelegramTestSession } from './session.js';
import { referralFlags } from './user-referral-policy.js';

type Tx = Prisma.TransactionClient;
type Environment = 'TEST' | 'PRODUCTION';
export function creatorReferralEnvironment(env: NodeJS.ProcessEnv = process.env): Environment | null {
  if (env.GPOINT_CREATOR_REFERRALS_ENABLED !== 'true') return null;
  if (productionMonetizationConfigured(env) && ['pilot','all'].includes(env.GPOINT_MONETIZATION_SCOPE ?? '')) return 'PRODUCTION';
  if (env.NODE_ENV === 'test' && env.GPOINT_CREATOR_REFERRAL_TEST_MODE === 'true' &&
      referralFlags({ ...env, GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_REFERRAL_AVAILABLE: 'true' }).available) return 'TEST';
  return null;
}
export function creatorReferralCode(start?: string) {
  return start && /^mref_[A-Za-z0-9_-]{22}$/.test(start) ? start.slice(5) : null;
}
// Calendar months in UTC, clamping leap-day and month-end dates.
export function referralWindowEnd(start: Date) {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, last));
  return end;
}
export const referralCommission = (net: bigint) => net > 0n ? net / 20n : 0n;

const HISTORY_PAGE_SIZE = 50;
type HistoryPosition = { createdAt: string; id: string };
function historyCursor(row: { createdAt: Date; id: string }) {
  return Buffer.from(JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id })).toString('base64url');
}
function parseHistoryCursor(cursor?: string): HistoryPosition | null {
  if (cursor === undefined) return null;
  try {
    if (!/^[A-Za-z0-9_-]{1,512}$/.test(cursor)) throw new Error();
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<HistoryPosition>;
    if (typeof value.id !== 'string' || !value.id || value.id.length > 128 || typeof value.createdAt !== 'string' ||
        new Date(value.createdAt).toISOString() !== value.createdAt) throw new Error();
    return { id: value.id, createdAt: value.createdAt };
  } catch { throw new BadRequestException('Invalid referral history cursor'); }
}

// Commissions are immutable. The timestamp and ID form a stable key even when timestamps tie.
export async function creatorReferralHistory(db: Pick<Tx, 'creatorReferralCommission'>, creatorId: string, environment: Environment, cursor?: string) {
  const position = parseHistoryCursor(cursor);
  const rows = await db.creatorReferralCommission.findMany({
    where: {
      attribution: { inviterCreatorId: creatorId, environment },
      ...(position ? { OR: [
        { createdAt: { lt: new Date(position.createdAt) } },
        { createdAt: new Date(position.createdAt), id: { lt: position.id } },
      ] } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: HISTORY_PAGE_SIZE + 1,
    select: { id: true, amountNano: true, createdAt: true },
  });
  const page = rows.slice(0, HISTORY_PAGE_SIZE);
  return { items: page.map(row => ({ id: row.id, amountNanoStars: row.amountNano.toString(), createdAt: row.createdAt.toISOString() })),
    nextCursor: rows.length > HISTORY_PAGE_SIZE ? historyCursor(page[page.length - 1]!) : null };
}

// Called only when the verified Telegram user is first created.
export async function attributeCreatorReferral(tx: Tx, userId: string, start: string | undefined, now: Date) {
  const environment = creatorReferralEnvironment(), code = creatorReferralCode(start);
  if (!environment || !code) return;
  if (environment === 'PRODUCTION') {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } });
    if (!user || !productionPilotAllowed(user.telegramUserId.toString())) return;
  }
  const rows = await tx.$queryRaw<{ creatorId: string; telegramUserId: bigint }[]>`
    SELECT c."creatorId", u."telegramUserId" FROM "CreatorReferralCode" c
    JOIN "CreatorProfile" p ON p."creatorId" = c."creatorId"
    JOIN "CreatorOwner" owner ON owner."creatorId" = c."creatorId" AND owner.role = 'OWNER'
    JOIN "User" u ON u.id = owner."userId"
    WHERE c.code = ${code} AND p.status = 'APPROVED' AND NOT p."isTestPersona"
      AND EXISTS (SELECT 1 FROM "CreatorOwner" o WHERE o."creatorId" = c."creatorId" AND o.role = 'OWNER')
      AND NOT EXISTS (SELECT 1 FROM "CreatorOwner" o WHERE o."creatorId" = c."creatorId" AND o."userId" = ${userId})
  `;
  const inviter = rows.find(row => environment !== 'PRODUCTION' || productionPilotAllowed(row.telegramUserId.toString()));
  if (!inviter) return;
  await tx.$executeRaw`INSERT INTO "CreatorReferralAttribution"
    (id, "inviterCreatorId", "referredUserId", "attributedAt", environment)
    VALUES (${randomUUID()}, ${inviter.creatorId}, ${userId}, ${now.toISOString()}::text::timestamp, ${environment})
    ON CONFLICT ("referredUserId") DO NOTHING`;
}

type Attribution = { id: string; inviterCreatorId: string; referredCreatorId: string | null; firstEarnedAt: Date | null; environment: Environment };
type Earning = { key: string; amount: bigint; occurredAt: Date; reverses: string | null };
type Commission = { id: string; sourceKey: string; amountNano: bigint };

async function serial<T>(db: PrismaClient, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
    catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || !['P2034','P2010','P2002'].includes(e.code) ||
          (e.code === 'P2010' && !['40001','23505'].includes(String(e.meta?.code))) || attempt >= 8) throw e;
      await new Promise(resolve => setTimeout(resolve, randomInt(5, Math.min(250, 15 * 2 ** attempt) + 1)));
    }
  }
}

// Lock the attribution and derive commissions only from confirmed, non-referral creator earnings.
export async function reconcileCreatorReferral(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<Attribution[]>`SELECT * FROM "CreatorReferralAttribution" WHERE id = ${id} FOR UPDATE`;
  const a = rows[0]; if (!a) return;
  if (!a.referredCreatorId) {
    const matches = await tx.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM "Creator" c JOIN "CreatorProfile" p ON p."creatorId" = c.id
      JOIN "CreatorOwner" o ON o."creatorId" = c.id AND o.role = 'OWNER'
      WHERE o."userId" = ${(await tx.$queryRaw<{ referredUserId: string }[]>`SELECT "referredUserId" FROM "CreatorReferralAttribution" WHERE id = ${id}`)[0]!.referredUserId}
        AND p.status = 'APPROVED' AND NOT p."isTestPersona" AND c.id <> ${a.inviterCreatorId}
        AND NOT EXISTS (SELECT 1 FROM "CreatorOwner" x JOIN "CreatorOwner" y ON x."userId" = y."userId"
          WHERE x."creatorId" = c.id AND y."creatorId" = ${a.inviterCreatorId})
        AND NOT EXISTS (SELECT 1 FROM "CreatorReferralAttribution" other WHERE other."referredCreatorId" = c.id)
    `;
    if (matches.length !== 1) {
      await tx.$executeRaw`UPDATE "CreatorReferralAttribution" SET "lastCheckedAt" = ${new Date().toISOString()}::text::timestamp WHERE id = ${id}`; return;
    }
    a.referredCreatorId = matches[0]!.id;
    await tx.$executeRaw`UPDATE "CreatorReferralAttribution" SET "referredCreatorId" = ${a.referredCreatorId} WHERE id = ${id}`;
  }
  const creator = a.referredCreatorId!;
  const sharedOwners = await tx.$queryRaw<{ found: boolean }[]>`SELECT EXISTS (
    SELECT 1 FROM "CreatorOwner" x JOIN "CreatorOwner" y ON x."userId" = y."userId"
    WHERE x."creatorId" = ${creator} AND y."creatorId" = ${a.inviterCreatorId}) AS found`;
  const giftEnv = a.environment, subEnv = giftEnv === 'PRODUCTION' ? 'production' : 'test';
  const earnings = await tx.$queryRaw<Earning[]>`
    SELECT 'g:' || e.id AS key, e."amountStars"::bigint * 1000000000 AS amount,
      GREATEST(e."createdAt", r."createdAt") AS "occurredAt",
      CASE WHEN e."reversesId" IS NULL THEN NULL ELSE 'g:' || e."reversesId" END AS reverses
    FROM "GiftLedgerEntry" e JOIN "GiftReceipt" r ON r."orderId" = e."orderId"
    WHERE e."creatorId" = ${creator} AND e.environment = ${giftEnv} AND e."recipientKind" = 'CREATOR'
    UNION ALL
    SELECT 'p:' || e.id, e."amountNano", e."createdAt",
      CASE WHEN original.id IS NULL THEN NULL ELSE 'p:' || original.id END
    FROM "PremiumFinancialEvent" e
    JOIN "PremiumSubscriptionPeriod" p ON p.id = e."periodId"
    JOIN "PremiumSubscription" s ON s.id = p."subscriptionId"
    LEFT JOIN "PremiumFinancialEvent" original ON original."sourceKey" = e."reversesKey"
    WHERE e."recipientId" = ${creator} AND s."authorizationEnvironment" = ${subEnv}
      AND e.kind IN ('CREATOR_CREDIT','CREATOR_REVERSAL') AND e."amountNano" IS NOT NULL
    ORDER BY "occurredAt", reverses NULLS FIRST, key
  `;
  const first = a.firstEarnedAt ?? earnings.find(e => e.amount > 0n && !e.reverses)?.occurredAt;
  if (first && !a.firstEarnedAt) await tx.$executeRaw`UPDATE "CreatorReferralAttribution" SET "firstEarnedAt" = ${first.toISOString()}::text::timestamp WHERE id = ${id}`;
  if (first) {
    const end = referralWindowEnd(first);
    for (const e of earnings) {
      if (!sharedOwners[0]?.found && !e.reverses && e.amount > 0n && e.occurredAt >= first && e.occurredAt < end) {
        const amount = referralCommission(e.amount);
        if (amount > 0n) await tx.$executeRaw`INSERT INTO "CreatorReferralCommission" (id, "attributionId", "sourceKey", "amountNano", "platformAmountNano", "createdAt")
          VALUES (${randomUUID()}, ${id}, ${e.key}, ${amount}, ${-amount}, ${new Date().toISOString()}::text::timestamp) ON CONFLICT ("sourceKey") DO NOTHING`;
      } else if (e.reverses && e.amount < 0n) {
        const original = await tx.$queryRaw<Commission[]>`SELECT id, "sourceKey", "amountNano" FROM "CreatorReferralCommission"
          WHERE "attributionId" = ${id} AND "sourceKey" = ${e.reverses} AND "reversesId" IS NULL`;
        if (original[0]) await tx.$executeRaw`INSERT INTO "CreatorReferralCommission"
          (id, "attributionId", "sourceKey", "amountNano", "platformAmountNano", "reversesId", "createdAt")
          VALUES (${randomUUID()}, ${id}, ${e.key}, ${-original[0].amountNano}, ${original[0].amountNano}, ${original[0].id}, ${new Date().toISOString()}::text::timestamp)
          ON CONFLICT ("sourceKey") DO NOTHING`;
      }
    }
  }
  await tx.$executeRaw`UPDATE "CreatorReferralAttribution" SET "lastCheckedAt" = ${new Date().toISOString()}::text::timestamp WHERE id = ${id}`;
}

export async function reconcileCreatorReferralsForOwner(tx: Tx, creatorId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CreatorReferralAttribution"
    WHERE "inviterCreatorId" = ${creatorId} AND environment = 'PRODUCTION' ORDER BY id`;
  for (const row of rows) await reconcileCreatorReferral(tx, row.id);
}
export async function recoverCreatorReferrals(db: PrismaClient) {
  const environment = creatorReferralEnvironment();
  // Existing obligations continue to be reconciled after new attribution is disabled.
  if (!environment && !productionMonetizationConfigured()) return;
  const env = environment ?? 'PRODUCTION';
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM "CreatorReferralAttribution"
    WHERE environment = ${env} ORDER BY "lastCheckedAt" ASC NULLS FIRST, id LIMIT 100`;
  for (const row of rows) {
    try { await serial(db, tx => reconcileCreatorReferral(tx, row.id)); }
    catch { console.warn('CREATOR_REFERRAL_RECONCILIATION_PENDING'); }
  }
}

export async function creatorReferralSummary(db: PrismaClient, creatorId: string, environment: Environment) {
  return serial(db, async tx => {
    await tx.$executeRaw`INSERT INTO "CreatorReferralCode" ("creatorId", code) VALUES (${creatorId}, ${randomBytes(16).toString('base64url')})
      ON CONFLICT ("creatorId") DO NOTHING`;
    const code = (await tx.$queryRaw<{ code: string }[]>`SELECT code FROM "CreatorReferralCode" WHERE "creatorId" = ${creatorId}`)[0]!.code;
    const rows = await tx.$queryRaw<{ id: string; referredCreatorId: string | null; displayName: string | null }[]>`
      SELECT a.id, a."referredCreatorId", c."displayName" FROM "CreatorReferralAttribution" a
      LEFT JOIN "Creator" c ON c.id = a."referredCreatorId"
      WHERE a."inviterCreatorId" = ${creatorId} AND a.environment = ${environment} ORDER BY a."attributedAt" DESC`;
    for (const row of rows) await reconcileCreatorReferral(tx, row.id);
    const total = (await tx.$queryRaw<{ amount: bigint }[]>`SELECT COALESCE(SUM(c."amountNano"),0)::bigint AS amount
      FROM "CreatorReferralCommission" c JOIN "CreatorReferralAttribution" a ON a.id = c."attributionId"
      WHERE a."inviterCreatorId" = ${creatorId} AND a.environment = ${environment}`)[0]!.amount;
    const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, ''), app = process.env.TELEGRAM_MINIAPP_SHORT_NAME;
    const link = bot && /^[A-Za-z0-9_]{5,32}$/.test(bot) && (!app || /^[A-Za-z0-9_]{1,64}$/.test(app))
      ? 'https://t.me/' + bot + (app ? '/' + app : '') + '?startapp=mref_' + code : null;
    const active = (await tx.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*) AS count FROM "CreatorReferralAttribution"
      WHERE "inviterCreatorId" = ${creatorId} AND environment = ${environment} AND "referredCreatorId" IS NOT NULL`)[0]!.count;
    const history = await creatorReferralHistory(tx, creatorId, environment);
    const creators = await tx.$queryRaw<{ id: string; displayName: string }[]>`
      SELECT c.id, c."displayName" FROM "CreatorReferralAttribution" a JOIN "Creator" c ON c.id = a."referredCreatorId"
      WHERE a."inviterCreatorId" = ${creatorId} AND a.environment = ${environment}
      ORDER BY a."attributedAt" DESC LIMIT 50`;
    return { available: true, link, invited: rows.length, active: Number(active), earnedNanoStars: total.toString(),
      history: history.items, historyNextCursor: history.nextCursor, creators };
  });
}
const db = new PrismaClient();
@Controller('creator/me/referrals')
export class CreatorReferralController {
  private async owner(headers: Record<string, string | undefined>) {
    const environment = creatorReferralEnvironment();
    if (!environment) throw new NotFoundException();
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const userId = environment === 'PRODUCTION'
      ? resolveVerifiedTelegramProductionSession(token, telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!))
      : resolveVerifiedTelegramTestSession(token);
    if (!userId) throw new UnauthorizedException();
    const user = await db.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } });
    if (!user || (environment === 'PRODUCTION' && !productionPilotAllowed(user.telegramUserId.toString()))) throw new UnauthorizedException();
    const owner = await db.creatorOwner.findFirst({ where: { userId, role: 'OWNER', creator: { profile: { status: 'APPROVED', isTestPersona: false } } }, select: { creatorId: true } });
    if (!owner) throw new NotFoundException();
    return { creatorId: owner.creatorId, environment };
  }
  @Get() async summary(@Headers() headers: Record<string, string | undefined>) {
    const { creatorId, environment } = await this.owner(headers);
    return creatorReferralSummary(db, creatorId, environment);
  }
  @Get('history') async history(@Headers() headers: Record<string, string | undefined>, @Query('cursor') cursor?: string) {
    const { creatorId, environment } = await this.owner(headers);
    return creatorReferralHistory(db, creatorId, environment, cursor);
  }
}
