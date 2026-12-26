import type { PrismaClient } from '@prisma/client';
import { paymentSupportUrl, paymentTermsUrl } from './payment-support.js';
import { productionMonetizationConfigured } from './monetization-environment.js';

const ID = 'gpoint:public-launch:v1';
const EVENT = 'PUBLIC_MONETIZATION_ACTIVATED';
const ENTITY = 'PUBLIC_LAUNCH';

// The activation switch is a separate, OWNER-approved configuration change
// after the application release has passed Runtime Verify. Dates from the
// deployment environment are never accepted as the public launch boundary.
export async function initializePublicLaunch(db: Pick<PrismaClient, '$transaction'>, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production' || env.GPOINT_MONETIZATION_SCOPE !== 'all') {
    if (env.GPOINT_PUBLIC_LAUNCH_ACTIVATE === 'true') throw Error('Invalid public launch configuration');
    return;
  }
  env.GPOINT_PUBLIC_ACCESS_START_AT = '';
  env.GPOINT_CREATOR_REVENUE_START_AT = '';
  if (env.GPOINT_PUBLIC_LAUNCH_ACTIVATE !== 'true') return;
  const required = ['GPOINT_MONETIZATION_ALL_APPROVED', 'GPOINT_MONETIZATION_PAYMENTS_APPROVED',
    'GPOINT_MONETIZATION_ENFORCEMENT_APPROVED', 'GPOINT_PREMIUM_PURCHASE', 'GPOINT_PREMIUM_ENTITLEMENT',
    'GPOINT_PREMIUM_ENFORCEMENT', 'GPOINT_POINTS_ENFORCEMENT', 'GPOINT_TRIAL_TRACKING',
    'GPOINT_GIFTS_PURCHASE', 'GPOINT_CREATOR_REVENUE_ACCOUNTING', 'GPOINT_REFERRAL_AVAILABLE',
    'GPOINT_REFERRAL_ATTRIBUTION', 'GPOINT_REFERRAL_REWARDS', 'GPOINT_CREATOR_REFERRALS_ENABLED',
    'GPOINT_AI_ACCESS_ENFORCEMENT', 'GPOINT_CONVERSATIONS_REVENUE_EVENTS'];
  if (!productionMonetizationConfigured(env) || required.some(key => env[key] !== 'true') ||
      !paymentSupportUrl(env) || !paymentTermsUrl(env) || env.GPOINT_PREMIUM_PRICE_STARS !== '499' || env.GPOINT_PAYMENT_PILOT_PRICING === 'true' ||
      env.GPOINT_PRO_PURCHASE === 'true' || env.GPOINT_PAYOUT_REQUESTS === 'true' ||
      env.GPOINT_CREATOR_REFERRAL_TEST_MODE === 'true' || Boolean(env.GPOINT_PAYMENT_PILOT_OWNER_ID || env.GPOINT_MONETIZATION_PILOT_IDS)) {
    throw Error('Invalid public launch configuration');
  }
  const boundary = await db.$transaction(async tx => {
    // This reserved, server-only event is durable and has a unique ID.
    // Concurrent starts and restarts all use the first committed DB timestamp.
    await tx.$executeRaw`INSERT INTO "ProductEvent" ("id", "eventType", "entityType", "createdAt")
      VALUES (${ID}, ${EVENT}, ${ENTITY}, clock_timestamp() AT TIME ZONE 'UTC')
      ON CONFLICT ("id") DO NOTHING`;
    const row = await tx.productEvent.findUnique({ where: { id: ID } });
    if (!row || row.eventType !== EVENT || row.entityType !== ENTITY || row.userId || row.creatorId ||
        !Number.isFinite(row.createdAt.getTime())) throw Error('Invalid public launch boundary');
    return row.createdAt.toISOString();
  });
  env.GPOINT_PUBLIC_ACCESS_START_AT = boundary;
  env.GPOINT_CREATOR_REVENUE_START_AT = boundary;
  console.info(JSON.stringify({ event: EVENT, activatedAt: boundary }));
}
