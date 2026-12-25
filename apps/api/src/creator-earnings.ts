import { creatorPayoutBalance, payoutContract } from './creator-payouts.js';
import { creatorReferralEnvironment } from './creator-referrals.js';
import { productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';
import { resolveVerifiedTelegramProductionSession } from './session.js';
import { creatorRevenueSummary, revenueEnabled } from './creator-revenue.js';
import { Controller, Get, Headers, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { CreatorEarningsSummaryDTO } from '../../../packages/contracts/src/index.js';
import { resolveSession } from './session.js';
import { authenticatedTelegramStarsTestUser, telegramStarsCreatorEarningsAvailability, telegramStarsTestMode, telegramStarsTestUserAllowed } from './telegram-stars.js';

const prisma = new PrismaClient();
type EarningsDatabase = { creatorOwner: { findFirst(args: unknown): Promise<{ creatorId: string } | null> } };

type CreatorEarningsCapability = ReturnType<typeof telegramStarsCreatorEarningsAvailability>;
export function buildCreatorEarningsSummary(creatorId: string, capability = telegramStarsCreatorEarningsAvailability()): CreatorEarningsSummaryDTO {
  if (capability.paymentsEnabled || capability.creatorAccountingAvailable) throw new Error('Creator earnings accounting is not implemented');
  return {
    creatorId,
    screenStatus: 'ready',
    accounting: { status: 'unavailable', unit: capability.unit, thisMonthStars: null, lifetimeStars: null, withdrawableStars: null, historyStatus: 'not_active' },
    payments: { status: 'disabled', unit: capability.unit },
    sources: { conversations: 'coming_soon', paidContent: 'coming_soon', tips: 'coming_soon', referrals: 'coming_soon' },
  };
}

export async function creatorEarningsForSession(authorization: string | undefined, database: EarningsDatabase = prisma, capability: CreatorEarningsCapability = telegramStarsCreatorEarningsAvailability()): Promise<CreatorEarningsSummaryDTO> {
  const userId = resolveSession(authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const owner = await database.creatorOwner.findFirst({
    where: { userId, role: 'OWNER', creator: { profile: { isTestPersona: false } } },
    select: { creatorId: true },
  });
  if (!owner) throw new NotFoundException('creator not found');
  return buildCreatorEarningsSummary(owner.creatorId, capability);
}

@Controller('creator')
export class CreatorEarningsController {
  @Get('me/earnings')
  async summary(@Headers() headers: Record<string, string | undefined>) {
    const result = await creatorEarningsForSession(headers.authorization);
    if (productionMonetizationConfigured()) {
      const user = resolveVerifiedTelegramProductionSession(headers.authorization?.replace(/^Bearer\s+/i, ''), telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
      const owner = user ? await prisma.creatorOwner.findFirst({ where: { userId: user, role: 'OWNER', creatorId: result.creatorId }, select: { id: true } }) : null;
      if (owner) {
        const [tips, recentTips, payout] = await Promise.all([
          prisma.$queryRaw<{ amount: bigint }[]>`SELECT COALESCE(SUM(e."amountStars"::bigint * 1000000000), 0)::bigint AS amount
            FROM "GiftLedgerEntry" e JOIN "GiftReceipt" r ON r."orderId" = e."orderId"
            WHERE e."creatorId" = ${result.creatorId} AND e.environment = 'PRODUCTION' AND e."recipientKind" = 'CREATOR'`,
          prisma.giftLedgerEntry.findMany({ where: { creatorId: result.creatorId, environment: 'PRODUCTION', recipientKind: 'CREATOR', source: 'TIPS', order: { receipt: { isNot: null } } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 5,
            select: { id: true, operation: true, amountStars: true, createdAt: true } }),
          creatorPayoutBalance(prisma, result.creatorId),
        ]);
        const referrals = await prisma.$queryRaw<{ amount: bigint }[]>`SELECT COALESCE(SUM(c."amountNano"), 0)::bigint AS amount
          FROM "CreatorReferralCommission" c JOIN "CreatorReferralAttribution" a ON a.id = c."attributionId"
          WHERE a."inviterCreatorId" = ${result.creatorId} AND a.environment = 'PRODUCTION'`;
        const conversationRevenue = revenueEnabled() ? await creatorRevenueSummary(prisma, result.creatorId) : undefined;
        const contract = payoutContract();
        return { ...result, conversationRevenue, creatorReferralsAvailable: creatorReferralEnvironment() === 'PRODUCTION', creatorReferralEarningsNanoStars: (referrals[0]?.amount ?? 0n).toString(),
          productionTips: { lifetimeNanoStars: (tips[0]?.amount ?? 0n).toString(),
            recent: recentTips.map(e => ({ id: e.id, operation: e.operation, amountStars: e.amountStars, occurredAt: e.createdAt.toISOString() })) },
          payout: { ...payout, requestsAvailable: Boolean(contract), minimumNanoStars: null,
            minimumMicroUsdt: contract?.minimumMicroUsdt.toString() ?? null, processingBusinessDays: contract?.processingBusinessDays ?? null } };
      }
    }
    if (revenueEnabled() && !productionMonetizationConfigured()) {
      const conversationRevenue = await creatorRevenueSummary(prisma, result.creatorId);
      if (!telegramStarsTestMode()) return { ...result, conversationRevenue };
      // Test and live accounting must never be combined.
    }
    if (!telegramStarsTestMode()) return result;
    const user = await authenticatedTelegramStarsTestUser(headers).catch(() => null);
    if (!user || !telegramStarsTestUserAllowed(user.telegramUserId.toString())) return result;
    const start = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const where = { creatorId: result.creatorId, environment: 'TEST', source: 'TIPS' };
    const [month, lifetime, recent] = await Promise.all([
      prisma.giftLedgerEntry.aggregate({ where: { ...where, createdAt: { gte: start } }, _sum: { amountStars: true } }),
      prisma.giftLedgerEntry.aggregate({ where, _sum: { amountStars: true } }),
      prisma.giftLedgerEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 5,
        select: { id: true, operation: true, amountStars: true, createdAt: true } }),
    ]);
    return { ...result, creatorReferralsAvailable: creatorReferralEnvironment() === 'TEST', testTips: { thisMonthStars: month._sum.amountStars ?? 0, lifetimeStars: lifetime._sum.amountStars ?? 0,
      recent: recent.map(e => ({ id: e.id, operation: e.operation, amountStars: e.amountStars, occurredAt: e.createdAt.toISOString() })) } };
  }
}
