import { attributeCreatorReferral } from './creator-referrals.js';
import { productionMonetizationConfigured, productionPilotAllowed, publicAccessStart, telegramIdentityFingerprint } from './monetization-environment.js';
import { randomBytes, randomInt } from 'node:crypto';
import { Controller, Get, Headers, Query, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { resolveSession, resolveVerifiedTelegramProductionSession } from './session.js';
import { premiumFlags } from './premium-subscription.js';
import { createErosEngineClient, type ErosHistoryMessage } from './eros-adapter.js';
import { canQualify, DAY_SECONDS, MAX_FREE_SECONDS, REFERRAL_CONTRACT, REWARD_SECONDS, TRIAL_SECONDS, referralCodeFromStart, referralFlags, settleAccess, utcMonthStart } from './user-referral-policy.js';
import { pointsPolicyApproved } from './points-policy.js';
import { pointsSnapshot } from './points-store.js';

type Tx = Prisma.TransactionClient;
const log = (event: string, fields: Record<string, string | number> = {}) => console.info(JSON.stringify({ event, ...fields }));
export function retryableReferralTransaction(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  if (error.code === 'P2034' || error.code === 'P2002') return true;
  return error.code === 'P2010' && 'meta' in error && !!error.meta && typeof error.meta === 'object' &&
    'code' in error.meta && ['40001', '40P01'].includes(String(error.meta.code));
}
const serializable = async <T>(db: PrismaClient, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
    catch (e) {
      if (!retryableReferralTransaction(e) || attempt >= 12) throw e;
      // Bounded exponential backoff with jitter prevents concurrent transactions
      // from repeatedly colliding in lockstep. Retry the entire aborted transaction.
      const ceiling = Math.min(250, 10 * 2 ** attempt);
      await new Promise(resolve => setTimeout(resolve, randomInt(Math.ceil(ceiling / 2), ceiling + 1)));
    }
  }
};
async function ensureCode(tx: Tx, userId: string) {
  const existing = await tx.userReferralCode.findUnique({ where: { userId } });
  if (existing) return existing;
  const code = await tx.userReferralCode.create({ data: { userId, code: randomBytes(16).toString('base64url') } });
  log('REFERRAL_CODE_CREATED');
  return code;
}
export async function ensureTrial(tx: Tx, userId: string, now: Date) {
  const current = await tx.userAccessEntitlement.findUnique({ where: { userId } });
  if (current) return current;
  const entitlement = await tx.userAccessEntitlement.create({ data: { userId, freeSeconds: TRIAL_SECONDS, accountedAt: now, intervalSeconds: TRIAL_SECONDS } });
  await tx.accessRewardLedger.create({ data: { userId, entryType: 'INITIAL_TRIAL_GRANTED', sourceEventId: 'trial:' + userId, durationSeconds: TRIAL_SECONDS, contractVersion: REFERRAL_CONTRACT, effectiveAt: now } });
  log('ACCESS_TRIAL_STARTED');
  return entitlement;
}
async function settle(tx: Tx, userId: string, now: Date) {
  const row = await tx.userAccessEntitlement.findUnique({ where: { userId } }) ??
    (referralFlags().trial ? await ensureTrial(tx, userId, now) :
      await tx.userAccessEntitlement.create({ data: { userId, freeSeconds: 0, accountedAt: now } }));
  const value = settleAccess(row, now);
  await tx.userAccessEntitlement.update({ where: { userId }, data: { freeSeconds: value.freeSeconds, referralSeconds: value.referralSeconds, accountedAt: value.accountedAt } });
  return value;
}
// Called only within the transaction that creates the authenticated Telegram user.
export async function attributeNewUser(tx: Tx, userId: string, start: string | undefined, now: Date) {
  const flags = referralFlags();
  if (productionMonetizationConfigured()) {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } });
    if (!user || !productionPilotAllowed(user.telegramUserId.toString())) return;
  }
  if (flags.trial) await ensureTrial(tx, userId, now);
  if (!flags.attribution) return;
  const code = referralCodeFromStart(start);
  if (!code) return;
  const inviter = await tx.userReferralCode.findUnique({ where: { code } });
  if (!inviter || inviter.userId === userId) { log('REFERRAL_ATTRIBUTION_REJECTED'); return; }
  // Limit bursts per inviter without rejecting ordinary users. Suspicious referrals await review.
  const configured = Number(process.env.GPOINT_REFERRAL_BURST_THRESHOLD ?? 20);
  const threshold = Number.isSafeInteger(configured) && configured > 0 && configured <= 10000 ? configured : 20;
  const recent = await tx.userReferral.count({ where: { inviterId: inviter.userId, attributedAt: { gte: new Date(now.getTime() - 3600000) } } });
  await tx.userReferral.create({ data: { inviterId: inviter.userId, referredId: userId, codeId: inviter.id,
    contractVersion: REFERRAL_CONTRACT, attributedAt: now, status: recent >= threshold ? 'UNDER_REVIEW' : 'PENDING',
    reasonCode: recent >= threshold ? 'INVITER_REGISTRATION_BURST' : null } });
  log(recent >= threshold ? 'REFERRAL_UNDER_REVIEW' : 'REFERRAL_ATTRIBUTED');
}
// Legacy pilot transition remains separately gated.
export function approvedTransitionTime(env: NodeJS.ProcessEnv = process.env): Date | null {
  if (!productionMonetizationConfigured(env) || env.GPOINT_EXISTING_TRANSITION_APPROVED !== 'true') return null;
  const raw = env.GPOINT_EXISTING_TRANSITION_AT ?? '';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(raw)) return null;
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) && date.toISOString() === raw ? date : null;
}
// Grant the launch trial once, on the first authenticated visit after launch.
// Existing balances and paid periods are never rewritten.
export async function ensurePublicLaunchTrial(tx: Tx, userId: string, createdAt: Date, now: Date) {
  const start = publicAccessStart();
  if (!productionMonetizationConfigured() || process.env.GPOINT_MONETIZATION_SCOPE !== 'all' ||
      !referralFlags().trial || !start || now < start || createdAt >= start) return;
  const sourceEventId = 'public-launch-trial:' + userId;
  const marker = await tx.$queryRaw<{ publicLaunchTrialEvaluatedAt: Date | null }[]>`
    SELECT "publicLaunchTrialEvaluatedAt" FROM "UserAccessEntitlement" WHERE "userId" = ${userId} FOR UPDATE`;
  if (marker[0]?.publicLaunchTrialEvaluatedAt) return;
  const paid = await tx.premiumSubscriptionPeriod.findFirst({ where: { subscription: { userId, authorizationEnvironment: 'production' },
    refundedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { endsAt: 'desc' }, select: { endsAt: true } });
  const current = await tx.userAccessEntitlement.findUnique({ where: { userId } });
  if (paid) {
    if (!current) await tx.userAccessEntitlement.create({ data: {
      userId, freeSeconds: 0, accountedAt: now, subscriptionEndsAt: paid.endsAt } });
    else await tx.userAccessEntitlement.update({ where: { userId }, data: { subscriptionEndsAt: paid.endsAt } });
    await tx.$executeRaw`UPDATE "UserAccessEntitlement" SET "publicLaunchTrialEvaluatedAt" = ${now} WHERE "userId" = ${userId}`;
    return;
  }
  if (current) {
    // Replace legacy free time with the launch trial, retaining referral time.
    await tx.userAccessEntitlement.update({ where: { userId }, data: {
      freeSeconds: TRIAL_SECONDS + current.referralSeconds,
      accountedAt: now, intervalSeconds: TRIAL_SECONDS } });
  } else {
    await tx.userAccessEntitlement.create({ data: { userId, freeSeconds: TRIAL_SECONDS,
      accountedAt: now, intervalSeconds: TRIAL_SECONDS } });
  }
  await tx.$executeRaw`UPDATE "UserAccessEntitlement" SET "publicLaunchTrialEvaluatedAt" = ${now} WHERE "userId" = ${userId}`;
  await tx.accessRewardLedger.create({ data: { userId, entryType: 'PUBLIC_LAUNCH_TRIAL_GRANTED',
    sourceEventId, durationSeconds: TRIAL_SECONDS, contractVersion: REFERRAL_CONTRACT, effectiveAt: now } });
}

async function preparePublicLaunchTrial(db: PrismaClient, userId: string, createdAt: Date, now: Date) {
  const start = publicAccessStart();
  if (!productionMonetizationConfigured() || process.env.GPOINT_MONETIZATION_SCOPE !== 'all' ||
      !referralFlags().trial || !start || now < start || createdAt >= start) return;
  const marker = await db.$queryRaw<{ publicLaunchTrialEvaluatedAt: Date | null }[]>`
    SELECT "publicLaunchTrialEvaluatedAt" FROM "UserAccessEntitlement" WHERE "userId" = ${userId}`;
  if (marker[0]?.publicLaunchTrialEvaluatedAt) return;
  await serializable(db, tx => ensurePublicLaunchTrial(tx, userId, createdAt, now));
}

export async function registerVerifiedTelegram(db: PrismaClient, raw: { id: number; username?: string; first_name?: string; last_name?: string; language_code?: string; is_premium?: boolean }, start?: string, now = new Date()) {
  return serializable(db, async tx => {
    const telegramUserId = BigInt(raw.id);
    const existing = await tx.user.findUnique({ where: { telegramUserId } });
    if (existing) {
      const user = await tx.user.update({ where: { id: existing.id }, data: { telegramUsername: raw.username, languageCode: raw.language_code, lastSeenAt: now } });
      await ensurePublicLaunchTrial(tx, user.id, user.createdAt, now);
      const transition = approvedTransitionTime();
      if (process.env.GPOINT_MONETIZATION_SCOPE !== 'all' && referralFlags().trial && transition && transition <= now && user.createdAt < transition && productionPilotAllowed(telegramUserId.toString()))
        await ensureTrial(tx, user.id, now);
      else if (referralFlags().trial && !productionMonetizationConfigured()) await ensureTrial(tx, user.id, now);
      return user;
    }
    const user = await tx.user.create({ data: { telegramUserId, telegramUsername: raw.username, firstName: raw.first_name,
      lastName: raw.last_name, languageCode: raw.language_code, isPremium: raw.is_premium, lastSeenAt: now } });
    await attributeNewUser(tx, user.id, start, now);
    await attributeCreatorReferral(tx, user.id, start, now);
    return user;
  });
}
async function processPending(tx: Tx, inviterId: string, now: Date) {
  let balance = await settle(tx, inviterId, now);
  const pending = await tx.userReferral.findMany({ where: { inviterId, status: { in: ['QUALIFIED', 'REWARD_PENDING'] } }, orderBy: [{ qualifiedAt: 'asc' }, { id: 'asc' }] });
  for (const referral of pending) {
    if (balance.freeSeconds + REWARD_SECONDS > MAX_FREE_SECONDS) {
      if (referral.status !== 'REWARD_PENDING') {
        await tx.accessRewardLedger.create({ data: { userId: inviterId, referralId: referral.id, entryType: 'REWARD_DEFERRED', sourceEventId: 'defer:' + referral.id, durationSeconds: REWARD_SECONDS, contractVersion: referral.contractVersion } });
        await tx.userReferral.update({ where: { id: referral.id }, data: { status: 'REWARD_PENDING' } });
        log('REFERRAL_REWARD_DEFERRED');
      }
      continue;
    }
    const type = referral.status === 'REWARD_PENDING' ? 'REWARD_ACTIVATED' : 'REFERRAL_REWARD_GRANTED';
    await tx.accessRewardLedger.create({ data: { userId: inviterId, referralId: referral.id, entryType: type, sourceEventId: 'reward:' + referral.id, durationSeconds: REWARD_SECONDS, contractVersion: referral.contractVersion, effectiveAt: now } });
    await tx.userAccessEntitlement.update({ where: { userId: inviterId }, data: { freeSeconds: { increment: REWARD_SECONDS }, referralSeconds: { increment: REWARD_SECONDS }, intervalSeconds: balance.freeSeconds + REWARD_SECONDS } });
    await tx.userReferral.update({ where: { id: referral.id }, data: { status: 'REWARDED', rewardedAt: now } });
    const updated = await tx.userAccessEntitlement.findUniqueOrThrow({ where: { userId: inviterId } });
    balance = settleAccess(updated, now);
    log('REFERRAL_REWARD_GRANTED');
  }
  return balance;
}
async function qualifyReferral(db: PrismaClient, userId: string, now: Date) {
  return serializable(db, async tx => {
    const referral = await tx.userReferral.findUnique({ where: { referredId: userId } });
    if (!referral || !['PENDING', 'QUALIFYING'].includes(referral.status)) return;
    const events = await tx.referralQualificationEvent.findMany({ where: { userId }, orderBy: [{ completedAt: 'asc' }, { id: 'asc' }] });
    if (!canQualify(events)) {
      if (events.length) await tx.userReferral.update({ where: { id: referral.id }, data: { status: 'QUALIFYING' } });
      log('REFERRAL_QUALIFICATION_PROGRESS', { exchanges: events.length });
      return;
    }
    await tx.userReferral.update({ where: { id: referral.id }, data: { status: 'QUALIFIED', qualifiedAt: now } });
    log('REFERRAL_QUALIFIED');
    await processPending(tx, referral.inviterId, now);
  });
}
export async function recordCompletedExchange(db: PrismaClient, userId: string, messageId: string, responseId: string, now = new Date()) {
  const flags = referralFlags();
  if (!flags.attribution || !flags.rewards) return;
  await serializable(db, async tx => {
    const referral = await tx.userReferral.findUnique({ where: { referredId: userId } });
    if (!referral || !['PENDING', 'QUALIFYING'].includes(referral.status)) return;
    const seenResponse = await tx.referralQualificationEvent.findUnique({ where: { userId_responseId: { userId, responseId } } });
    if (seenResponse && seenResponse.messageId !== messageId) { log('REFERRAL_REWARD_DUPLICATE'); return; }
    const previous = await tx.referralQualificationEvent.findUnique({ where: { userId_messageId: { userId, messageId } } });
    if (previous) { await tx.referralQualificationEvent.update({ where: { id: previous.id }, data: {} }); return; }
    const recent = await tx.referralQualificationEvent.count({ where: { userId, completedAt: { gte: new Date(now.getTime() - 60_000) } } });
    const configured = Number(process.env.GPOINT_REFERRAL_EXCHANGES_PER_MINUTE ?? 30);
    const threshold = Number.isSafeInteger(configured) && configured > 0 && configured <= 1000 ? configured : 30;
    if (recent >= threshold) {
      await tx.userReferral.update({ where: { id: referral.id }, data: { status: 'UNDER_REVIEW', reasonCode: 'EXCHANGE_FREQUENCY' } });
      log('REFERRAL_UNDER_REVIEW');
      return;
    }
    await tx.referralQualificationEvent.upsert({ where: { userId_messageId: { userId, messageId } }, update: {}, create: { userId, messageId, responseId, completedAt: now } });
  });
  // Persist the evidence before processing so a failed qualification can be recovered.
  await qualifyReferral(db, userId, now);
}
// Persist the request before calling Eros. Only identifiers are stored, never message bodies.
export async function stageReferralExchange(db: PrismaClient, userId: string, erosUserId: string, sessionId: string, clientMessageId: string, now = new Date()) {
  const flags = referralFlags();
  if (!flags.attribution || !flags.rewards) return false;
  const referral = await db.userReferral.findUnique({ where: { referredId: userId }, select: { status: true } });
  if (!referral || !['PENDING', 'QUALIFYING'].includes(referral.status)) return false;
  await db.referralExchangeIntent.upsert({ where: { userId_clientMessageId: { userId, clientMessageId } },
    create: { userId, erosUserId, sessionId, clientMessageId, createdAt: now }, update: {} });
  return true;
}

// Referral tracking is best effort and must never prevent an ordinary chat send.
export async function beginReferralTracking(db: PrismaClient, userId: string, erosUserId: string, sessionId: string, messageId: string) {
  const flags = referralFlags();
  if (!flags.attribution || !flags.rewards) return false;
  try { return await stageReferralExchange(db, userId, erosUserId, sessionId, messageId); }
  catch { log('REFERRAL_INTENT_WRITE_FAILED'); return false; }
}

export async function finishReferralTracking(db: PrismaClient, tracked: boolean, userId: string, messageId: string, responseId: string) {
  const flags = referralFlags();
  if (!tracked || !flags.attribution || !flags.rewards) return;
  try {
    await recordCompletedExchange(db, userId, messageId, responseId);
    await db.referralExchangeIntent.deleteMany({ where: { userId, clientMessageId: messageId } });
  } catch { log('REFERRAL_PROCESSING_FAILED'); }
}

// The next message must be an assistant response to this exact client request.
// Never infer completion from an uncorrelated or incomplete history page.
export function completedReferralExchange(messages: ErosHistoryMessage[], clientMessageId: string) {
  const index = messages.findIndex(m => m.role === 'user' && m.client_msg_id === clientMessageId);
  if (index < 0 || (index > 0 && messages[index - 1].role !== 'assistant')) return null;
  const next = messages[index + 1];
  if (!next || next.role !== 'assistant' || !next.content.trim() ||
      Date.parse(next.sent_at) < Date.parse(messages[index].sent_at)) return null;
  return { responseId: next.id, completedAt: new Date(next.sent_at) };
}

export async function recoverReferralExchanges(db: PrismaClient, historyClient: Pick<NonNullable<ReturnType<typeof createErosEngineClient>>, 'history'> | null = createErosEngineClient()) {
  const flags = referralFlags();
  if (!flags.attribution || !flags.rewards) return;
  const intents = await db.referralExchangeIntent.findMany({ orderBy: [{ lastCheckedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }], take: 100 });
  const eros = historyClient;
  if (!eros) return;
  for (const intent of intents) {
    try {
      let before: string | undefined;
      let nextPageFirst: ErosHistoryMessage | undefined;
      // Search backward until the request is found or history predates the intent.
      for (let page = 0; page < 20; page++) {
        const history = await eros.history(intent.erosUserId, intent.sessionId, 50, before);
        const messages = nextPageFirst ? [...history.messages, nextPageFirst] : history.messages;
        const match = completedReferralExchange(messages, intent.clientMessageId);
        if (match) {
          await recordCompletedExchange(db, intent.userId, intent.clientMessageId, match.responseId, match.completedAt);
          await db.referralExchangeIntent.delete({ where: { id: intent.id } });
          break;
        }
        const first = history.messages[0];
        if (!first || history.messages.length < 50 || first.id === before ||
            Date.parse(first.sent_at) < intent.createdAt.getTime() - 60_000) break;
        before = first.id;
        nextPageFirst = first;
      }
    } catch { log('REFERRAL_EXCHANGE_RECOVERY_FAILED'); }
    finally { await db.referralExchangeIntent.updateMany({ where: { id: intent.id }, data: { lastCheckedAt: new Date() } }); }
  }
}

export async function recoverReferralRewards(db: PrismaClient, now = new Date()) {
  if (!referralFlags().rewards) return;
  await recoverReferralExchanges(db);
  const qualifying = await db.userReferral.findMany({ where: { status: { in: ['PENDING', 'QUALIFYING'] } }, select: { referredId: true } });
  for (const row of qualifying) await qualifyReferral(db, row.referredId, now);
  const rows = await db.userReferral.findMany({ where: { status: { in: ['QUALIFIED', 'REWARD_PENDING'] } }, distinct: ['inviterId'], select: { inviterId: true } });
  for (const row of rows) await serializable(db, tx => processPending(tx, row.inviterId, now));
}
export async function accessState(db: PrismaClient, userId: string, now = new Date()) {
  const flags = referralFlags();
  if (productionMonetizationConfigured() && (flags.trial || premiumFlags().entitlement)) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { telegramUserId: true, createdAt: true } });
    if (user && flags.trial) await preparePublicLaunchTrial(db, userId, user.createdAt, now);
    const row = await db.userAccessEntitlement.findUnique({ where: { userId }, select: { userId: true } });
    if (!user || !productionPilotAllowed(user.telegramUserId.toString()) || !row) {
      const paid = await db.premiumSubscriptionPeriod.findFirst({ where: { subscription: { userId }, refundedAt: null,
        startsAt: { lte: now }, endsAt: { gt: now } }, select: { endsAt: true } });
      if (paid) return { status: 'SUBSCRIPTION_ACTIVE', remainingFreeSeconds: 0, referralSeconds: 0, expiresAt: paid.endsAt.toISOString(),
        serverNow: now.toISOString(), intervalSeconds: null, subscriptionStatus: 'ACTIVE', enforcementEnabled: false };
      return { status: 'UNAVAILABLE', enforcementEnabled: false, serverNow: now.toISOString() };
    }
  }
  if (!flags.trial && !premiumFlags().entitlement) {
    const paid = productionMonetizationConfigured() && await db.premiumSubscriptionPeriod.findFirst({
      where: { subscription: { userId }, refundedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { endsAt: true } });
    if (!paid) return { status: 'UNAVAILABLE', enforcementEnabled: false, serverNow: now.toISOString() };
    return { status: 'SUBSCRIPTION_ACTIVE', remainingFreeSeconds: 0, referralSeconds: 0, expiresAt: paid.endsAt.toISOString(),
      serverNow: now.toISOString(), intervalSeconds: null, subscriptionStatus: 'ACTIVE', enforcementEnabled: false };
  }
  return serializable(db, async tx => {
    const balance = flags.rewards ? await processPending(tx, userId, now) : await settle(tx, userId, now);
    const status = balance.subscriptionActive ? 'SUBSCRIPTION_ACTIVE' : balance.freeSeconds <= 0 ? 'EXPIRED' :
      balance.referralSeconds > 0 ? 'BONUS_ACTIVE' : balance.freeSeconds < DAY_SECONDS ? 'ENDING_SOON' : 'FREE_TRIAL';
    return { status, remainingFreeSeconds: balance.freeSeconds, referralSeconds: balance.referralSeconds,
      expiresAt: balance.expiresAt?.toISOString() ?? null, serverNow: now.toISOString(),
      intervalSeconds: balance.intervalSeconds, subscriptionStatus: balance.subscriptionActive ? 'ACTIVE' : 'INACTIVE',
      enforcementEnabled: flags.enforcement || premiumFlags().enforcement };
  });
}
export async function assertChatAccess(db: PrismaClient, userId: string) {
  const premium = premiumFlags();
  if (productionMonetizationConfigured() && (referralFlags().enforcement || premium.enforcement)) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { telegramUserId: true, createdAt: true } });
    if (!user || !productionPilotAllowed(user.telegramUserId.toString())) return true;
    if (referralFlags().trial) await preparePublicLaunchTrial(db, userId, user.createdAt, new Date());
    // Pilot accounts without an entitlement retain the existing pilot behavior.
    if (process.env.GPOINT_MONETIZATION_SCOPE !== 'all') {
      const entitlement = await db.userAccessEntitlement.findUnique({ where: { userId }, select: { userId: true } });
      if (!entitlement) return true;
    }
  }
  if (!referralFlags().enforcement && !premium.enforcement) return true;
  if (premium.enforcement) {
    const paid = await db.premiumSubscriptionPeriod.findFirst({ where: { subscription: { userId }, refundedAt: null, startsAt: { lte: new Date() }, endsAt: { gt: new Date() } }, select: { id: true } });
    if (paid) return true;
    // Verified test users may reach chat before opening their access card.
    // Initialize the existing trial contract through its normal transaction.
    if (referralFlags().trial) {
      const state = await accessState(db, userId);
      return state.status !== 'EXPIRED' && state.status !== 'UNAVAILABLE';
    }
    const entitlement = await db.userAccessEntitlement.findUnique({ where: { userId } });
    return !!entitlement && settleAccess(entitlement, new Date()).freeSeconds > 0;
  }
  const state = await accessState(db, userId);
  const permitted = state.status !== 'EXPIRED' && state.status !== 'UNAVAILABLE';
  if (!permitted) log('ACCESS_REQUEST_DENIED');
  return permitted;
}
function linkFor(code: string) {
  const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '');
  const app = process.env.TELEGRAM_MINIAPP_SHORT_NAME;
  if (!bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot) || (app && !/^[A-Za-z0-9_]{1,64}$/.test(app))) return null;
  return 'https://t.me/' + bot + (app ? '/' + app : '') + '?startapp=ref_' + code;
}
export async function referralSummary(db: PrismaClient, userId: string, now = new Date()) {
  const flags = referralFlags();
  if (!flags.available) return { available: false, contractVersion: REFERRAL_CONTRACT, link: null };
  if (productionMonetizationConfigured()) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } });
    if (!user || !productionPilotAllowed(user.telegramUserId.toString())) return { available: false, contractVersion: REFERRAL_CONTRACT, link: null };
  }
  return serializable(db, async tx => {
    const code = await ensureCode(tx, userId);
    if (flags.rewards) await processPending(tx, userId, now);
    const month = utcMonthStart(now);
    const [invited, active, earned, pending, access, lastReward] = await Promise.all([
      tx.userReferral.count({ where: { inviterId: userId, attributedAt: { gte: month } } }),
      tx.userReferral.count({ where: { inviterId: userId, qualifiedAt: { gte: month } } }),
      tx.accessRewardLedger.aggregate({ where: { userId, entryType: { in: ['REFERRAL_REWARD_GRANTED','REWARD_ACTIVATED'] }, effectiveAt: { gte: month } }, _sum: { durationSeconds: true } }),
      tx.userReferral.count({ where: { inviterId: userId, status: { in: ['REWARD_PENDING','UNDER_REVIEW'] } } }),
      tx.userAccessEntitlement.findUnique({ where: { userId } }),
      tx.accessRewardLedger.findFirst({ where: { userId, entryType: { in: ['REFERRAL_REWARD_GRANTED', 'REWARD_ACTIVATED'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } }),
    ]);
    return { available: true, contractVersion: REFERRAL_CONTRACT, link: linkFor(code.code), invited, active,
      earnedSeconds: earned._sum.durationSeconds ?? 0, pending, lastRewardId: lastReward?.id ?? null, freeSeconds: access ? settleAccess(access, now).freeSeconds : null };
  });
}
export async function referralHistory(db: PrismaClient, userId: string, cursor?: string) {
  if (!referralFlags().available) return { available: false, items: [], nextCursor: null };
  if (productionMonetizationConfigured()) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } });
    if (!user || !productionPilotAllowed(user.telegramUserId.toString())) return { available: false, items: [], nextCursor: null };
  }
  const rows = await db.userReferral.findMany({ where: { inviterId: userId }, orderBy: [{ attributedAt: 'desc' }, { id: 'desc' }],
    take: 21, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: { id: true, attributedAt: true, status: true, rewardedAt: true } });
  return { available: true, items: rows.slice(0, 20).map((r, i) => ({ key: r.id, label: 'Friend', joinedAt: r.attributedAt.toISOString(), status: r.status, rewardedAt: r.rewardedAt?.toISOString() ?? null, rewardSeconds: r.rewardedAt ? REWARD_SECONDS : null })),
    nextCursor: rows.length > 20 ? rows[19].id : null };
}
const db = new PrismaClient();
@Controller('me') export class UserReferralController {
  private uid(h: Record<string, string | undefined>) {
    const token = h.authorization?.replace(/^Bearer\s+/i, '');
    const id = productionMonetizationConfigured()
      ? resolveVerifiedTelegramProductionSession(token, telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!))
      : resolveSession(token);
    if (!id) throw new UnauthorizedException();
    return id;
  }
  @Get('access') async access(@Headers() h: Record<string, string | undefined>) {
    const userId = this.uid(h);
    const state = await accessState(db, userId);
    return pointsPolicyApproved() ? { ...state, points: await pointsSnapshot(db, userId) } : state;
  }
  @Get('referrals') summary(@Headers() h: Record<string, string | undefined>) { return referralSummary(db, this.uid(h)); }
  @Get('referrals/history') history(@Headers() h: Record<string, string | undefined>, @Query('cursor') cursor?: string) { return referralHistory(db, this.uid(h), cursor); }
}
