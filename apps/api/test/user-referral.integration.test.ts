import test, { before, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomUUID, randomInt } from 'node:crypto';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { registerVerifiedTelegram, referralSummary, referralHistory, recordCompletedExchange, accessState, recoverReferralRewards, stageReferralExchange, recoverReferralExchanges, completedReferralExchange } from '../src/user-referral.js';
import { TRIAL_SECONDS, MAX_FREE_SECONDS, REWARD_SECONDS } from '../src/user-referral-policy.js';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
const canonicalCI = process.env.CI === 'true' && process.env.NODE_ENV === 'test' &&
  url.hostname === '127.0.0.1' && url.pathname === '/gpoint' && url.username === 'gpoint' &&
  url.password === 'gpoint_dev_only';
const disposable = ['127.0.0.1', 'localhost'].includes(url.hostname) && url.pathname.endsWith('_test') && process.env.NODE_ENV === 'test';
if (!canonicalCI && !disposable) throw new Error('Disposable loopback test database required');
// Canonical CI uses a shared database named gpoint. Create a separate, uniquely named
// database before enabling test-only referral flags. Never enable them on the shared DB.
const admin = canonicalCI ? new PrismaClient({ datasourceUrl: url.toString() }) : null;
const isolatedName = 'gpoint_referral_' + randomUUID().replaceAll('-', '') + '_test';
if (canonicalCI) {
  const isolated = new URL(url); isolated.pathname = '/' + isolatedName;
  process.env.DATABASE_URL = isolated.toString();
}
Object.assign(process.env, { GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_REFERRAL_AVAILABLE: 'true', GPOINT_TRIAL_TRACKING: 'true', GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true', GPOINT_AI_ACCESS_ENFORCEMENT: 'true', TELEGRAM_BOT_USERNAME: 'gpoint_test_bot' });
const db = new PrismaClient();
let created = false;
before(async () => {
  if (!admin) return;
  await admin.$executeRawUnsafe('CREATE DATABASE "' + isolatedName + '"');
  created = true;
  execFileSync('pnpm', ['--filter', '@gpoint/db', 'exec', 'prisma', 'migrate', 'deploy'], { env: process.env, stdio: 'pipe' });
});
after(async () => {
  await db.$disconnect();
  if (admin) {
    try { if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + isolatedName + '" WITH (FORCE)'); }
    finally { await admin.$disconnect(); }
  }
});
const start = new Date('2026-12-01T00:00:00Z');
const hour = (n: number) => new Date(start.getTime() + n * 3600000);
const testIdBase = randomInt(1_000_000_000, 2_000_000_000) * 100;
const user = (id: number, ref?: string) => registerVerifiedTelegram(db, { id: testIdBase + id }, ref, start);
test('registration, concurrency, qualification, ledger and pending recovery', async () => {
  const inviter = await user(10001);
  const summary = await referralSummary(db, inviter.id, start);
  assert.ok(summary.link);
  const code = await db.userReferralCode.findUniqueOrThrow({ where: { userId: inviter.id } });
  const other = await user(10002);
  await referralSummary(db, other.id, start);
  const code2 = await db.userReferralCode.findUniqueOrThrow({ where: { userId: other.id } });
  const contenders = await Promise.all([user(10003, 'ref_' + code.code), user(10003, 'ref_' + code2.code)]);
  assert.equal(contenders[0].id, contenders[1].id);
  const referred = contenders[0];
  const ref = await db.userReferral.findUniqueOrThrow({ where: { referredId: referred.id } });
  await user(10002, 'ref_' + code.code);
  await user(10001, 'ref_' + code.code);
  assert.equal(await db.userReferral.count({ where: { referredId: { in: [inviter.id, other.id] } } }), 0);
  await Promise.all(Array.from({ length: 5 }, (_, i) => recordCompletedExchange(db, referred.id, 'm' + i, 'r' + i, hour(i))));
  await recordCompletedExchange(db, referred.id, 'm0', 'r0', hour(1));
  assert.equal(await db.referralQualificationEvent.count({ where: { userId: referred.id } }), 5);
  assert.equal((await db.userReferral.findUniqueOrThrow({ where: { id: ref.id } })).status, 'QUALIFYING');
  await Promise.all(Array.from({ length: 4 }, () => recordCompletedExchange(db, referred.id, 'return', 'reply', hour(24))));
  assert.equal((await db.userReferral.findUniqueOrThrow({ where: { id: ref.id } })).status, 'REWARDED');
  assert.equal(await db.accessRewardLedger.count({ where: { sourceEventId: 'reward:' + ref.id } }), 1);
  assert.equal(await db.referralQualificationEvent.count({ where: { userId: referred.id } }), 6);
  assert.equal((await referralHistory(db, ref.inviterId)).items.length, 1);
  const state = await accessState(db, ref.inviterId, hour(24));
  assert.equal("remainingFreeSeconds" in state ? state.remainingFreeSeconds : null, TRIAL_SECONDS - 24 * 3600 + REWARD_SECONDS);
  await assert.rejects(db.$executeRaw`UPDATE "AccessRewardLedger" SET "durationSeconds" = 1 WHERE "sourceEventId" = ${'reward:' + ref.id}`);
  const ent = await db.userAccessEntitlement.findUniqueOrThrow({ where: { userId: ref.inviterId } });
  await db.userAccessEntitlement.update({ where: { userId: ref.inviterId }, data: { freeSeconds: MAX_FREE_SECONDS, referralSeconds: 0, accountedAt: hour(24), subscriptionEndsAt: hour(100) } });
  const paidState = await accessState(db, ref.inviterId, hour(24));
  assert.equal(paidState.status, 'SUBSCRIPTION_ACTIVE');
  assert.equal('expiresAt' in paidState ? paidState.expiresAt : null, hour(100).toISOString());
  const next = await user(10004, 'ref_' + (ref.inviterId === inviter.id ? code.code : code2.code));
  for (let i=0;i<5;i++) await recordCompletedExchange(db, next.id, 'n'+i, 'r'+i, hour(24+i));
  await recordCompletedExchange(db, next.id, 'nr', 'rr', hour(48));
  assert.equal((await db.userReferral.findUniqueOrThrow({ where: { referredId: next.id } })).status, 'REWARD_PENDING');
  const activated = await accessState(db, ref.inviterId, hour(100 + 72));
  assert.equal(activated.status, 'BONUS_ACTIVE');
  assert.equal('remainingFreeSeconds' in activated && activated.remainingFreeSeconds, MAX_FREE_SECONDS);
  assert.equal('expiresAt' in activated && activated.expiresAt, hour(100 + 72 + 720).toISOString());
  assert.equal('intervalSeconds' in activated && activated.intervalSeconds, MAX_FREE_SECONDS);
  await recoverReferralRewards(db, hour(100 + 72));
  assert.equal((await db.userReferral.findUniqueOrThrow({ where: { referredId: next.id } })).status, 'REWARDED');
  assert.equal(ent.userId, ref.inviterId);
});

test('durable intent recovers a completed response once and rejects uncorrelated history', async () => {
  const inviter = await user(10011);
  await referralSummary(db, inviter.id, start);
  const code = await db.userReferralCode.findUniqueOrThrow({ where: { userId: inviter.id } });
  const referred = await user(10012, 'ref_' + code.code);
  await stageReferralExchange(db, referred.id, 'eros-user', 'session', 'client-1', start);
  const message = (id: string, role: string, client?: string) => ({
    id, role, content: 'fixture', sent_at: start.toISOString(), ...(client ? { client_msg_id: client } : {})
  });
  const userMessage = message('u1', 'user', 'client-1');
  const assistant = message('a1', 'assistant');
  assert.equal(completedReferralExchange([userMessage], 'client-1'), null);
  assert.equal(completedReferralExchange([userMessage, message('u2', 'user', 'other'), assistant], 'client-1'), null);
  assert.equal(completedReferralExchange([userMessage, assistant], 'other'), null);
  const history = { history: async () => ({ messages: [userMessage, assistant], total: 2 }) };
  await recoverReferralExchanges(db, history);
  await recoverReferralExchanges(db, history);
  assert.equal(await db.referralQualificationEvent.count({ where: { userId: referred.id, responseId: 'a1' } }), 1);
  assert.equal(await db.referralExchangeIntent.count({ where: { userId: referred.id } }), 0);
});

test('referral records prevent hard deletion while the append-only ledger is retained', async () => {
  const account = await user(10021);
  await assert.rejects(db.user.delete({ where: { id: account.id } }), (error: unknown) =>
    !!error && typeof error === 'object' && 'code' in error && error.code === 'P2003');
  assert.equal(await db.accessRewardLedger.count({ where: { userId: account.id, entryType: 'INITIAL_TRIAL_GRANTED' } }), 1);
});
