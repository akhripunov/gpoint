import { Controller, Get, Headers, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { CreatorEarningsSummaryDTO } from '../../../packages/contracts/src/index.js';
import { resolveSession } from './session.js';
import { telegramStarsCreatorEarningsAvailability } from './telegram-stars.js';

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
    return creatorEarningsForSession(headers.authorization);
  }
}
