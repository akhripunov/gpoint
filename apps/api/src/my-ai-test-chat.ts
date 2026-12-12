import { uuidV5, erosGenomeIdentityFor } from './eros-adapter.js';
import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, Headers, HttpException, NotFoundException, Param, Post, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ErosAdapterError, createErosEngineClient, decodeErosCursor, encodeErosCursor } from './eros-adapter.js';
import { erosGenomeNameNeedsSync } from './eros-genome-provisioning.js';
import { loadGpointAgeAssurance } from './gpoint-chat-store.js';
import { creatorServiceNotice } from './creator-messages.js';
import { resolveSession } from './session.js';
import type { ErosWorldEnrollment } from './eros-world-enrollment.js';

const TEST_SUBSCRIBER_NAMESPACE = 'ba945dba-d159-53a5-9f2d-3d7951dc8e9a';
const TEST_EROS_USER_NAMESPACE = 'ef9d4c22-5c0c-5f37-94b9-84bdc98cc978';
const TEST_EROS_CREATOR_NAMESPACE = 'c65b8e3f-d45d-54ed-8a8e-6b63412e48bc';
const GPOINT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DAILY_LIMIT = 10_000;

export type MyAiTestChatIdentity = {
  virtualSubscriberId: string;
  erosUserId: string;
  erosCreatorId: string;
};

/** Test Chat identities occupy namespaces distinct from subscribers and LAB. */
export function myAiTestChatIdentityFor(ownerUserId: string, creatorId: string, generation: number): MyAiTestChatIdentity {
  if (!GPOINT_ID.test(ownerUserId) || !GPOINT_ID.test(creatorId) || !Number.isSafeInteger(generation) || generation < 1) {
    throw new Error('my_ai_test_chat_identity_invalid');
  }
  const identity = `${ownerUserId}\0${creatorId}\0${generation}`;
  return {
    virtualSubscriberId: uuidV5(TEST_SUBSCRIBER_NAMESPACE, identity),
    erosUserId: uuidV5(TEST_EROS_USER_NAMESPACE, identity),
    erosCreatorId: uuidV5(TEST_EROS_CREATOR_NAMESPACE, creatorId),
  };
}

export type MyAiTestChatConfig = {
  enabled: boolean;
  lifecycleReady: boolean;
  lifecycleAclReady: boolean;
  fullWorldEnabled: boolean;
  dailyLimit: number;
  totalDailyLimit: number;
  worldEnrollment: boolean | null;
  inactivityTtlHours: number;
  maxDailyResets: number;
  maxActiveWorlds: number;
  worldDailyBudgetCents: number;
};

function positiveInt(value: string | undefined, max: number): number {
  if (!value || !/^[1-9][0-9]{0,5}$/.test(value)) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= max ? parsed : 0;
}

export function myAiTestChatConfig(env: NodeJS.ProcessEnv = process.env): MyAiTestChatConfig {
  const rawLimit = env.GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT ?? '';
  const parsedLimit = /^[1-9][0-9]{0,4}$/.test(rawLimit) ? Number(rawLimit) : 0;
  const dailyLimit = Number.isSafeInteger(parsedLimit) && parsedLimit <= MAX_DAILY_LIMIT ? parsedLimit : 0;
  const rawTotalLimit = env.GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT ?? '';
  const parsedTotalLimit = /^[1-9][0-9]{0,5}$/.test(rawTotalLimit) ? Number(rawTotalLimit) : 0;
  const totalDailyLimit = Number.isSafeInteger(parsedTotalLimit) && parsedTotalLimit <= 100_000 ? parsedTotalLimit : 0;
  const worldEnrollment = env.GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT === 'true' ? true
    : env.GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT === 'false' ? false : null;
  const inactivityTtlHours = env.GPOINT_MY_AI_TEST_CHAT_WORLD_IDLE_TTL_HOURS === undefined
    ? 24 : positiveInt(env.GPOINT_MY_AI_TEST_CHAT_WORLD_IDLE_TTL_HOURS, 24 * 365);
  // These limits have no invented defaults: an owner-reviewed, calculated
  // value must be supplied before the Full World feature can be enabled.
  const maxDailyResets = positiveInt(env.GPOINT_MY_AI_TEST_CHAT_MAX_DAILY_RESETS, 100);
  const maxActiveWorlds = positiveInt(env.GPOINT_MY_AI_TEST_CHAT_MAX_ACTIVE_WORLDS, 100);
  const worldDailyBudgetCents = positiveInt(env.GPOINT_MY_AI_TEST_CHAT_WORLD_DAILY_BUDGET_CENTS, 100_000_000);
  const lifecycleReady = env.EROS_ENABLED === 'true' && inactivityTtlHours > 0;
  const lifecycleAclReady = env.EROS_WORLD_LIFECYCLE_ACL_READY === 'true';
  // The Eros usage ledger aggregates some World/Stories calls under shared
  // sentinel identities. A configured budget is not an enforced spend cap;
  // keep Full World disabled until a separately verified cap exists.
  const worldSpendCapEnforced = false;
  const baseEnabled = env.GPOINT_MY_AI_TEST_CHAT_ENABLED === 'true' && env.EROS_ENABLED === 'true' &&
    dailyLimit > 0 && totalDailyLimit > 0;
  const fullWorldEnabled = baseEnabled && lifecycleReady && lifecycleAclReady &&
    worldEnrollment === true && maxDailyResets > 0 && maxActiveWorlds > 0 && worldDailyBudgetCents > 0 &&
    worldSpendCapEnforced && env.GPOINT_MY_AI_TEST_CHAT_WORLD_BUDGET_APPROVED === 'true' &&
    env.GPOINT_MY_AI_TEST_CHAT_ERASURE_POLICY_APPROVED === 'true' &&
    env.EROS_USER_ERASE_SECRET !== undefined && new TextEncoder().encode(env.EROS_USER_ERASE_SECRET).byteLength >= 32;
  return {
    enabled: baseEnabled,
    lifecycleReady,
    lifecycleAclReady,
    fullWorldEnabled,
    dailyLimit,
    totalDailyLimit,
    worldEnrollment,
    inactivityTtlHours,
    maxDailyResets,
    maxActiveWorlds,
    worldDailyBudgetCents,
  };
}

export class MyAiTestChatQuotaError extends Error {
  constructor(readonly code: 'MY_AI_TEST_CHAT_LIMIT' | 'MY_AI_TEST_CHAT_STALE_RETRY') {
    super(code);
  }
}

type TurnStatus = 'RESERVED' | 'COMPLETED' | 'FAILED';
type TurnRow = { id: string; ownerUserId: string; generation: number; usageDate: Date; status: TurnStatus };
type QuotaTx = {
  $queryRawUnsafe(query: string, ...values: unknown[]): Promise<unknown>;
  myAiTestChatTurn: {
    findUnique(args: unknown): Promise<TurnRow | null>;
    count(args: unknown): Promise<number>;
    create(args: unknown): Promise<TurnRow>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
};
type QuotaDb = { $transaction<T>(callback: (tx: QuotaTx) => Promise<T>, options?: unknown): Promise<T> };

export type MyAiTestChatTurnReservation = {
  ownerUserId: string;
  creatorId: string;
  generation: number;
  clientMessageId: string;
  usageDate: Date;
  dailyLimit: number;
  totalDailyLimit: number;
};

function validUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function reserveMyAiTestChatTurn(db: QuotaDb, input: MyAiTestChatTurnReservation): Promise<{ id: string; duplicate: boolean; generation: number }> {
  if (!GPOINT_ID.test(input.ownerUserId) || !GPOINT_ID.test(input.creatorId) || !validUuid(input.clientMessageId) ||
      !Number.isSafeInteger(input.generation) || input.generation < 1 || !Number.isSafeInteger(input.dailyLimit) || input.dailyLimit < 1 ||
      !Number.isSafeInteger(input.totalDailyLimit) || input.totalDailyLimit < 1 ||
      !(input.usageDate instanceof Date) || !Number.isFinite(input.usageDate.getTime())) {
    throw new Error('my_ai_test_chat_request_invalid');
  }
  const usageDate = new Date(Date.UTC(input.usageDate.getUTCFullYear(), input.usageDate.getUTCMonth(), input.usageDate.getUTCDate()));
  return db.$transaction(async (tx) => {
    // Serialize only reservations for this model and UTC day, never Eros I/O.
    const dateKey = usageDate.toISOString().slice(0, 10);
    await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text', `my-ai-test-chat:global:${dateKey}`);
    await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text', `my-ai-test-chat:${input.creatorId}:${dateKey}`);
    const where = { creatorId_clientMessageId: { creatorId: input.creatorId, clientMessageId: input.clientMessageId } };
    const prior = await tx.myAiTestChatTurn.findUnique({ where });
    if (prior && (prior.ownerUserId !== input.ownerUserId || prior.generation !== input.generation)) throw new MyAiTestChatQuotaError('MY_AI_TEST_CHAT_STALE_RETRY');
    // A replay of an already counted turn never reserves another slot. A failed
    // turn, however, must compete for a new slot under both quota locks.
    // An ambiguous reservation from yesterday might not have reached Eros at all.
    // Do not turn it into an unmetered new inference request today.
    if (prior?.status === 'RESERVED' && prior.usageDate.getTime() !== usageDate.getTime()) throw new MyAiTestChatQuotaError('MY_AI_TEST_CHAT_STALE_RETRY');
    if (prior && prior.status !== 'FAILED') return { id: prior.id, duplicate: true, generation: prior.generation };
    const used = await tx.myAiTestChatTurn.count({ where: { creatorId: input.creatorId, usageDate, status: { in: ['RESERVED', 'COMPLETED'] } } });
    if (used >= input.dailyLimit) throw new MyAiTestChatQuotaError('MY_AI_TEST_CHAT_LIMIT');
    const globalUsed = await tx.myAiTestChatTurn.count({ where: { usageDate, status: { in: ['RESERVED', 'COMPLETED'] } } });
    if (globalUsed >= input.totalDailyLimit) throw new MyAiTestChatQuotaError('MY_AI_TEST_CHAT_LIMIT');
    if (prior) {
      const renewed = await tx.myAiTestChatTurn.updateMany({ where: { id: prior.id, status: 'FAILED' }, data: { status: 'RESERVED', usageDate, completedAt: null } });
      if (renewed.count !== 1) throw new MyAiTestChatQuotaError('MY_AI_TEST_CHAT_STALE_RETRY');
      return { id: prior.id, duplicate: true, generation: prior.generation };
    }
    const created = await tx.myAiTestChatTurn.create({ data: {
      ownerUserId: input.ownerUserId, creatorId: input.creatorId, generation: input.generation,
      usageDate, clientMessageId: input.clientMessageId, status: 'RESERVED',
    } });
    return { id: created.id, duplicate: false, generation: created.generation };
  }, { isolationLevel: 'ReadCommitted', maxWait: 2_000, timeout: 5_000 });
}

export async function settleMyAiTestChatTurn(db: QuotaDb, turnId: string, result: 'COMPLETED' | 'FAILED'): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.myAiTestChatTurn.updateMany({
      where: { id: turnId, status: 'RESERVED' },
      data: { status: result, ...(result === 'COMPLETED' ? { completedAt: new Date() } : { completedAt: null }) },
    });
  }, { maxWait: 2_000, timeout: 5_000 });
}

/** Count completed and in-flight Reset reservations under the owner-wide DB lock. */
export async function reserveMyAiTestChatResetCapacity(tx: any, ownerUserId: string, now: Date, maxDailyResets: number): Promise<void> {
  if (!GPOINT_ID.test(ownerUserId) || !Number.isSafeInteger(maxDailyResets) || maxDailyResets < 1 || !Number.isFinite(now.getTime())) {
    throw new Error('my_ai_test_chat_reset_reservation_invalid');
  }
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`my-ai-test-chat-reset-owner:${ownerUserId}`}, 0))::text`;
  const utcDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const completed = await tx.myAiTestChatArchive.count({ where: { ownerUserId, resetRequestedAt: { gte: utcDay } } });
  const reserved = await tx.myAiTestChat.count({ where: { ownerUserId, resetReservedAt: { gte: utcDay } } });
  if (completed + reserved >= maxDailyResets) unavailable('MY_AI_TEST_CHAT_RESET_LIMIT', 429);
}

const prisma = new PrismaClient();
type MyAiTestChatWorldLifecycleClient = Pick<NonNullable<ReturnType<typeof createErosEngineClient>>, 'sessions' | 'unenrollMyAiTestChatWorld' | 'archiveSessions' | 'eraseMyAiTestChatUser'>;
let testWorldEnrollmentOverride: ErosWorldEnrollment | undefined;
export function setMyAiTestChatWorldEnrollmentForTests(callback: ErosWorldEnrollment): () => void {
  if (process.env.NODE_ENV !== 'test') throw new Error('test_world_enrollment_override_forbidden');
  const previous = testWorldEnrollmentOverride;
  testWorldEnrollmentOverride = callback;
  return () => { testWorldEnrollmentOverride = previous; };
}
const LEASE_MS = 300_000;
const MESSAGE_LIMIT = 4_000;
const MAX_LIFECYCLE_BACKOFF_MS = 6 * 60 * 60 * 1000;

function lifecycleRetryDelayMs(attempts: number): number {
  return Math.min(MAX_LIFECYCLE_BACKOFF_MS, 30_000 * (2 ** Math.min(10, Math.max(0, attempts - 1))));
}

function userId(headers: Record<string, string | undefined>): string {
  const id = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
  if (!id) throw new UnauthorizedException();
  return id;
}

function unavailable(code = 'MY_AI_TEST_CHAT_UNAVAILABLE', status = 503): never {
  throw new HttpException({ code }, status);
}

export function myAiTestChatGenomeReady(creatorId: string, genomeId: string | null | undefined, card: string | null | undefined, displayName: string, provisioning: boolean): boolean {
  return Boolean(genomeId && genomeId === erosGenomeIdentityFor(creatorId) && card && !provisioning && !erosGenomeNameNeedsSync(card, displayName));
}

export function matchesTestChatGeneration(current: { generation: number } | null, expected: unknown): boolean {
  return typeof expected === 'number' && Number.isSafeInteger(expected) && expected >= 1 && current?.generation === expected;
}

async function eligibleCreator(ownerUserId: string, creatorId: string) {
  const owner = await prisma.creatorOwner.findFirst({
    where: { userId: ownerUserId, creatorId, role: 'OWNER' },
    select: { creator: { select: {
      id: true, displayName: true,
      profile: { select: { isTestPersona: true, erosGenomeId: true, personaGenomeJson: true } },
      telegramChannel: { select: { status: true } },
    } } },
  });
  const creator = owner?.creator;
  if (!creator || creator.profile?.isTestPersona || creator.telegramChannel?.status !== 'CONNECTED') {
    throw new NotFoundException({ code: 'MY_AI_TEST_CHAT_NOT_AVAILABLE' });
  }
  const age = await loadGpointAgeAssurance(prisma, ownerUserId);
  if (!age.eligible) throw new HttpException({ code: 'AGE_ASSURANCE_REQUIRED' }, 403);
  const policy = await creatorServiceNotice(ownerUserId);
  if (!policy.accepted) throw new HttpException({ code: 'CHAT_DISCLOSURE_UPDATE_REQUIRED' }, 403);
  if (!creator.profile?.erosGenomeId || !creator.profile.personaGenomeJson) {
    unavailable('MY_AI_TEST_CHAT_PERSONA_UPDATING', 409);
  }
  const job = await prisma.erosGenomeProvisioningJob.findUnique({ where: { creatorId: creator.id }, select: { creatorId: true } });
  if (!myAiTestChatGenomeReady(creator.id, creator.profile.erosGenomeId, creator.profile.personaGenomeJson, creator.displayName, Boolean(job))) unavailable('MY_AI_TEST_CHAT_PERSONA_UPDATING', 409);
  return { ...creator, genomeId: creator.profile.erosGenomeId };
}

function erosClient() {
  const client = createErosEngineClient(process.env, undefined, testWorldEnrollmentOverride);
  if (!client) unavailable('MY_AI_TEST_CHAT_UNAVAILABLE', 503);
  return client;
}

async function mappingFor(ownerUserId: string, creatorId: string) {
  const existing = await prisma.myAiTestChat.findUnique({ where: { ownerUserId_creatorId: { ownerUserId, creatorId } } });
  if (existing) return existing;
  const identity = myAiTestChatIdentityFor(ownerUserId, creatorId, 1);
  try {
    return await prisma.myAiTestChat.create({ data: {
      ownerUserId, creatorId, generation: 1, status: 'ACTIVE',
      erosUserId: identity.erosUserId, erosCreatorId: identity.erosCreatorId,
    } });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'P2002') {
      return prisma.myAiTestChat.findUniqueOrThrow({ where: { ownerUserId_creatorId: { ownerUserId, creatorId } } });
    }
    throw error;
  }
}

async function archiveOldGeneration(eros: MyAiTestChatWorldLifecycleClient, row: any, leaseToken: string, database: any = prisma, releaseLease = false) {
  if (!row.archivedErosUserId) return row;
  const oldGeneration = row.generation - 1;
  const retiringWorldEnrollment = row.archivedWorldEnrolled === true;
  const expectedOld = myAiTestChatIdentityFor(row.ownerUserId, row.creatorId, oldGeneration);
  if (oldGeneration < 1 || expectedOld.erosUserId !== row.archivedErosUserId ||
      (row.archivedInstanceId !== null && !validUuid(row.archivedInstanceId))) {
    unavailable('MY_AI_TEST_CHAT_RESET_IDENTITY_INVALID', 409);
  }
  const finalizing = row.status !== 'ERASURE_PENDING';
  if (finalizing) {
    const sessions = await eros.sessions(row.archivedErosUserId);
    if (sessions.some((session) => session.channel !== 'text' || !session.instanceId)) {
      unavailable('MY_AI_TEST_CHAT_RESET_IDENTITY_INVALID', 409);
    }
    const instances = new Set(sessions.map((session) => session.instanceId as string));
    if (row.archivedInstanceId) instances.add(row.archivedInstanceId);
    if (instances.size > 1) unavailable('MY_AI_TEST_CHAT_RESET_IDENTITY_INVALID', 409);
    for (const instanceId of instances) {
      const session = sessions.find((item) => item.instanceId === instanceId)?.sessionId ?? null;
      if (retiringWorldEnrollment) {
        await eros.unenrollMyAiTestChatWorld(row.archivedErosUserId, session, instanceId, {
          ownerUserId: row.ownerUserId, creatorId: row.creatorId, generation: oldGeneration,
        });
      }
      await eros.archiveSessions(row.archivedErosUserId, instanceId);
    }
    if (retiringWorldEnrollment && instances.size === 0) {
      await eros.unenrollMyAiTestChatWorld(row.archivedErosUserId, null, null, {
        ownerUserId: row.ownerUserId, creatorId: row.creatorId, generation: oldGeneration,
      });
    }
    const marked = await database.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, leaseToken, status: 'RESET_PENDING', archivedErosUserId: row.archivedErosUserId },
      data: { status: 'ERASURE_PENDING', updatedAt: new Date() },
    });
    if (marked.count !== 1) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
    row = { ...row, status: 'ERASURE_PENDING' };
  }
  // The endpoint is idempotent and can be retried after an ambiguous network
  // result. Generation and namespace are re-derived, never accepted from the client.
  await eros.eraseMyAiTestChatUser(row.archivedErosUserId, {
    ownerUserId: row.ownerUserId, creatorId: row.creatorId, generation: oldGeneration,
  });
  const cleared = await database.$transaction(async (tx: any) => {
    const expectedStatus = 'ERASURE_PENDING';
    const current = await tx.myAiTestChat.findUnique({ where: { id: row.id }, select: { ownerUserId: true, creatorId: true, generation: true, status: true, archivedErosUserId: true, archivedInstanceId: true, leaseToken: true, resetReservedAt: true } });
    if (!current || current.generation !== row.generation || current.status !== expectedStatus || current.leaseToken !== leaseToken || current.archivedErosUserId !== row.archivedErosUserId) return 0;
    await tx.myAiTestChatArchive.upsert({
      where: { ownerUserId_creatorId_generation: { ownerUserId: current.ownerUserId, creatorId: current.creatorId, generation: row.generation - 1 } },
      create: { ownerUserId: current.ownerUserId, creatorId: current.creatorId, generation: row.generation - 1, erosUserId: row.archivedErosUserId, instanceId: row.archivedInstanceId, resetRequestedAt: current.resetReservedAt },
      update: { erosUserId: row.archivedErosUserId, instanceId: row.archivedInstanceId, resetRequestedAt: current.resetReservedAt ?? undefined, archivedAt: new Date() },
    });
    const updated = await tx.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, status: expectedStatus, leaseToken, archivedErosUserId: row.archivedErosUserId },
      // Keep archivedInstanceId as a generation fence until the new Eros
      // session has been persisted. A restart between Erasure and startSession
      // must still reject accidental reuse of the previous instance.
      data: { archivedErosUserId: null, archivedWorldEnrolled: false, resetReservedAt: null, status: 'START_PENDING', leaseToken: releaseLease ? null : leaseToken, leaseExpiresAt: releaseLease ? null : row.leaseExpiresAt, lifecycleAttempts: 0, lifecycleNextAttemptAt: null, lifecycleLastErrorCode: null },
    });
    return updated.count;
  }, { isolationLevel: 'Serializable', maxWait: 2_000, timeout: 5_000 });
  if (cleared !== 1) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
  return { ...row, archivedErosUserId: null, archivedWorldEnrolled: false, resetReservedAt: null, status: 'START_PENDING' };
}

async function ensureTestSession(ownerUserId: string, creator: any, expectedGeneration?: number) {
  const eros = erosClient();
  let row = await mappingFor(ownerUserId, creator.id);
  if (expectedGeneration !== undefined && !matchesTestChatGeneration(row, expectedGeneration)) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
  if (row.status === 'WORLD_SUSPEND_PENDING') unavailable('MY_AI_TEST_CHAT_WORLD_SUSPEND_PENDING', 409);
  if (['RESET_PENDING', 'ERASURE_PENDING'].includes(row.status) && row.lifecycleNextAttemptAt instanceof Date && row.lifecycleNextAttemptAt > new Date()) {
    unavailable('MY_AI_TEST_CHAT_LIFECYCLE_RETRY_PENDING', 409);
  }
  if (['ACTIVE', 'INACTIVE'].includes(row.status) && row.instanceId && row.sessionId) return { eros, row };
  const now = new Date();
  const leaseToken = randomUUID();
  const lease = await prisma.myAiTestChat.updateMany({
    where: { id: row.id, generation: row.generation, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
    data: {
      leaseToken, leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
      status: ['RESET_PENDING', 'ERASURE_PENDING'].includes(row.status) ? row.status : 'START_PENDING',
    },
  });
  if (lease.count !== 1) unavailable('MY_AI_TEST_CHAT_START_IN_PROGRESS', 409);
  row = await prisma.myAiTestChat.findUniqueOrThrow({ where: { id: row.id } });
  if (row.leaseToken !== leaseToken || (expectedGeneration !== undefined && row.generation !== expectedGeneration)) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
  // archiveOldGeneration clears the archived pointers after Erasure. Retain the
  // verified old instance locally so a same-instance response from Eros cannot
  // accidentally reuse the retired generation after a Reset.
  const retiredInstanceId = row.archivedInstanceId;
  try {
    if (['RESET_PENDING', 'ERASURE_PENDING'].includes(row.status)) row = await archiveOldGeneration(eros, row, leaseToken);
    const session = await eros.startSession(row.erosUserId, creator.genomeId);
    if (row.instanceId && row.instanceId !== session.instanceId) throw new ErosAdapterError('eros_test_chat_instance_mismatch', 409);
    if (retiredInstanceId && retiredInstanceId === session.instanceId) throw new ErosAdapterError('eros_test_chat_instance_reused', 409);
    const saved = await prisma.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, erosUserId: row.erosUserId, leaseToken },
      data: { sessionId: session.sessionId, instanceId: session.instanceId, archivedInstanceId: null, status: 'ACTIVE', leaseToken: null, leaseExpiresAt: null, updatedAt: new Date() },
    });
    if (saved.count !== 1) {
      // Only fence off a response for an identity superseded by Reset. A stale lease
      // for the same generation may have returned the active instance another caller uses.
      const current = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, erosUserId: true } });
      if (current && (current.generation !== row.generation || current.erosUserId !== row.erosUserId)) {
        await eros.archiveSessions(row.erosUserId, session.instanceId).catch(() => undefined);
      }
      unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
    }
    return { eros, row: { ...row, ...session, status: 'ACTIVE' } };
  } catch (error) {
    const persisted = await prisma.myAiTestChat.findUnique({
      where: { id: row.id },
      select: { generation: true, status: true, leaseToken: true, lifecycleAttempts: true },
    });
    const lifecyclePending = persisted && ['RESET_PENDING', 'ERASURE_PENDING', 'WORLD_SUSPEND_PENDING'].includes(persisted.status);
    await prisma.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, leaseToken,
        ...(persisted ? { status: persisted.status } : {}) },
      // Lifecycle status is persisted before remote Eros calls. Preserve that
      // monotonic state on failure so an ambiguous Erasure response cannot
      // roll ERASURE_PENDING back and replay earlier steps unnecessarily.
      data: {
        ...(lifecyclePending ? {
          lifecycleAttempts: { increment: 1 },
          lifecycleNextAttemptAt: new Date(Date.now() + lifecycleRetryDelayMs((persisted?.lifecycleAttempts ?? 0) + 1)),
          lifecycleLastErrorCode: 'MY_AI_TEST_CHAT_LIFECYCLE_FAILED',
        } : {}),
        leaseToken: null, leaseExpiresAt: null,
      },
    });
    if (error instanceof HttpException) throw error;
    throw error;
  }
}

/**
 * Reuses the existing Core API lifecycle tick; this is a bounded selector,
 * not a second chat/world scheduler. Failed Unenroll stays pending and is
 * retried on a later tick; no session, World, or memory is erased here.
 */
export async function suspendIdleMyAiTestChatsOnce(
  database: any = prisma,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
  erosOverride?: MyAiTestChatWorldLifecycleClient,
): Promise<number> {
  const config = myAiTestChatConfig(env);
  if (!config.lifecycleReady) return 0;
  const cutoff = now.getTime() - config.inactivityTtlHours * 60 * 60 * 1000;
  const featureDisabled = env.GPOINT_MY_AI_TEST_CHAT_ENABLED !== 'true';
  const candidateIds = await database.$queryRaw<Array<{ id: string }>>`
    SELECT m."id"
    FROM "MyAiTestChat" m
    LEFT JOIN "TelegramChannel" tc ON tc."creatorId" = m."creatorId"
    WHERE (m."lifecycleNextAttemptAt" IS NULL OR m."lifecycleNextAttemptAt" <= ${now})
      AND (m."leaseExpiresAt" IS NULL OR m."leaseExpiresAt" <= ${now})
      AND (
        m."status" IN ('RESET_PENDING', 'ERASURE_PENDING', 'WORLD_SUSPEND_PENDING')
        OR (m."status" = 'ACTIVE' AND m."lastActivityAt" IS NOT NULL AND (
          ${featureDisabled}::boolean OR m."lastActivityAt" <= ${new Date(cutoff)}
          OR tc."status" IS DISTINCT FROM 'CONNECTED'
          OR NOT EXISTS (SELECT 1 FROM "CreatorOwner" co
            WHERE co."creatorId" = m."creatorId" AND co."userId" = m."ownerUserId" AND co."role" = 'OWNER')
        ))
      )
    ORDER BY CASE m."status" WHEN 'ERASURE_PENDING' THEN 0 WHEN 'RESET_PENDING' THEN 1
      WHEN 'WORLD_SUSPEND_PENDING' THEN 2 ELSE 3 END,
      COALESCE(m."lifecycleNextAttemptAt", m."lastActivityAt", m."updatedAt"), m."id"
    LIMIT 100
  `;
  if (!candidateIds.length) return 0;
  const selectedIds: string[] = candidateIds.map((candidateId: { id: string }) => candidateId.id);
  const found = await database.myAiTestChat.findMany({
    where: { id: { in: selectedIds } },
    select: {
      id: true, ownerUserId: true, creatorId: true, generation: true, status: true,
      erosUserId: true, instanceId: true, sessionId: true, leaseToken: true,
      archivedErosUserId: true, archivedInstanceId: true, archivedWorldEnrolled: true,
      resetReservedAt: true, leaseExpiresAt: true, lastActivityAt: true,
      lifecycleAttempts: true, lifecycleNextAttemptAt: true,
      creator: { select: { owners: { select: { userId: true, role: true } }, telegramChannel: { select: { status: true } } } },
    },
  });
  const foundById = new Map(found.map((row: { id: string }) => [row.id, row]));
  const candidates = selectedIds.map((id) => foundById.get(id)).filter(Boolean) as any[];
  let suspended = 0;
  let failed = 0;
  const eros = erosOverride ?? erosClient();
  for (const candidate of candidates) {
    const resetPending = candidate.status === 'RESET_PENDING';
    const erasurePending = candidate.status === 'ERASURE_PENDING';
    const token = randomUUID();
    const lease = await database.myAiTestChat.updateMany({
      where: {
        id: candidate.id, generation: candidate.generation,
        status: candidate.status,
        AND: [
          { OR: [{ lifecycleNextAttemptAt: null }, { lifecycleNextAttemptAt: { lte: now } }] },
          { OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
        ],
      },
      data: { status: erasurePending ? 'ERASURE_PENDING' : resetPending ? 'RESET_PENDING' : 'WORLD_SUSPEND_PENDING', leaseToken: token, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) },
    });
    if (lease.count !== 1) continue;
    try {
      const expected = myAiTestChatIdentityFor(candidate.ownerUserId, candidate.creatorId, candidate.generation);
      const endingGeneration = resetPending || erasurePending;
      const targetUserId = endingGeneration ? candidate.archivedErosUserId : candidate.erosUserId;
      const targetGeneration = endingGeneration ? candidate.generation - 1 : candidate.generation;
      if (!targetUserId || targetGeneration < 1) throw new Error('test_identity_mismatch');
      const identity = myAiTestChatIdentityFor(candidate.ownerUserId, candidate.creatorId, targetGeneration);
      if (identity.erosUserId !== targetUserId || (!endingGeneration && expected.erosUserId !== candidate.erosUserId)) throw new Error('test_identity_mismatch');
      if (resetPending || erasurePending) {
        // Resume an interrupted Reset/Erasure after API restart. The helper
        // durably sequences Unenroll → Archive → Erasure and the native
        // Erasure endpoint is idempotent. It leaves the new generation
        // START_PENDING for the next owner-initiated chat request.
        await archiveOldGeneration(eros, { ...candidate, leaseToken: token }, token, database, true);
        suspended += 1;
        continue;
      }
      const sessions = await eros.sessions(targetUserId);
      if (sessions.some((session) => session.channel !== 'text' || !session.instanceId)) throw new Error('test_session_mismatch');
    const instances = new Set(sessions.map((session: { instanceId: string | null }) => session.instanceId as string));
      if (resetPending && candidate.archivedInstanceId) instances.add(candidate.archivedInstanceId);
      if (!resetPending && candidate.instanceId) instances.add(candidate.instanceId);
      if (instances.size > 1) throw new Error('test_instance_mismatch');
      const instanceId = instances.values().next().value ?? null;
      const sessionId = instanceId ? sessions.find((session) => session.instanceId === instanceId)?.sessionId ?? null : null;
      await eros.unenrollMyAiTestChatWorld(targetUserId, sessionId, instanceId, {
        ownerUserId: candidate.ownerUserId, creatorId: candidate.creatorId, generation: targetGeneration,
      });
      const saved = await database.myAiTestChat.updateMany({
        where: { id: candidate.id, generation: candidate.generation, status: resetPending ? 'RESET_PENDING' : 'WORLD_SUSPEND_PENDING', leaseToken: token },
        data: { status: resetPending ? 'RESET_PENDING' : 'INACTIVE', lifecycleAttempts: 0, lifecycleNextAttemptAt: null, lifecycleLastErrorCode: null, leaseToken: null, leaseExpiresAt: null, updatedAt: new Date() },
      });
      if (saved.count !== 1) throw new Error('test_lifecycle_fence_lost');
      suspended += 1;
    } catch {
      const persisted = await database.myAiTestChat.findUnique({
        where: { id: candidate.id },
        select: { generation: true, status: true, leaseToken: true, lifecycleAttempts: true },
      });
      if (!persisted || persisted.generation !== candidate.generation || persisted.leaseToken !== token ||
          !['RESET_PENDING', 'ERASURE_PENDING', 'WORLD_SUSPEND_PENDING'].includes(persisted.status)) continue;
      await database.myAiTestChat.updateMany({
        where: { id: candidate.id, generation: candidate.generation, status: persisted.status, leaseToken: token },
        data: {
          lifecycleAttempts: { increment: 1 },
          lifecycleNextAttemptAt: new Date(now.getTime() + lifecycleRetryDelayMs(persisted.lifecycleAttempts + 1)),
          lifecycleLastErrorCode: 'MY_AI_TEST_CHAT_LIFECYCLE_FAILED',
          leaseToken: null, leaseExpiresAt: null,
        },
      });
      // Safe classification only: never emit user/session ids or upstream error bodies.
      failed += 1;
      continue;
    }
  }
  if (failed > 0) console.error('[My AI test-chat] lifecycle cleanup incomplete', { failed });
  return suspended;
}

export function startMyAiTestChatLifecycle(): () => void {
  const tick = () => {
    void suspendIdleMyAiTestChatsOnce().catch(() => {
      console.error('[My AI test-chat] lifecycle tick failed', { code: 'MY_AI_TEST_CHAT_LIFECYCLE_FAILED' });
    });
  };
  const timer = setInterval(tick, 60_000);
  timer.unref?.();
  tick();
  return () => clearInterval(timer);
}

async function acquireTestChatSendLease(ownerUserId: string, creatorId: string, row: any, config: MyAiTestChatConfig) {
  const now = new Date();
  const token = randomUUID();
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`my-ai-test-chat-reset:${ownerUserId}:${creatorId}`}, 0))::text`;
    const current = await tx.myAiTestChat.findUnique({ where: { id: row.id } });
    if (!current || current.generation !== row.generation || current.erosUserId !== row.erosUserId ||
        current.sessionId !== row.sessionId || !['ACTIVE', 'INACTIVE'].includes(current.status)) return false;
    if (current.leaseExpiresAt && current.leaseExpiresAt > now) return false;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('my-ai-test-chat:world-cap', 0))::text`;
    const hadWorld = config.fullWorldEnabled && current.status === 'ACTIVE' && current.lastActivityAt !== null;
    if (config.fullWorldEnabled && !hadWorld) {
      const activeWorlds = await tx.myAiTestChat.count({ where: {
        status: { in: ['ACTIVE', 'WORLD_SUSPEND_PENDING', 'RESET_PENDING', 'ERASURE_PENDING'] },
        OR: [{ lastActivityAt: { not: null } }, { archivedErosUserId: { not: null } }],
      } });
      if (activeWorlds >= config.maxActiveWorlds) return false;
    }
    const claimed = await tx.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, erosUserId: row.erosUserId, sessionId: row.sessionId,
        status: current.status, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
      data: { status: 'ACTIVE', lastActivityAt: config.fullWorldEnabled ? now : null, leaseToken: token, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) },
    });
    return claimed.count === 1;
  }, { isolationLevel: 'ReadCommitted', maxWait: 2_000, timeout: 5_000 });
  if (!result) unavailable('MY_AI_TEST_CHAT_WORLD_LIMIT', 429);
  return token;
}

async function releaseTestChatSendLease(row: any, token: string): Promise<void> {
  await prisma.myAiTestChat.updateMany({
    where: { id: row.id, generation: row.generation, erosUserId: row.erosUserId, sessionId: row.sessionId, status: 'ACTIVE', leaseToken: token },
    data: { leaseToken: null, leaseExpiresAt: null, updatedAt: new Date() },
  });
}

function safeErosFailure(error: unknown): never {
  const status = error instanceof ErosAdapterError ? Math.max(400, Math.min(599, error.status)) : 503;
  throw new HttpException({ code: 'MY_AI_TEST_CHAT_GENERATION_FAILED' }, status);
}

@Controller('creator/me/personas/:creatorId/test-chat')
export class MyAiTestChatController {
  @Get()
  async status(@Headers() headers: Record<string, string | undefined>, @Param('creatorId') creatorId: string) {
    const ownerUserId = userId(headers);
    const creator = await eligibleCreator(ownerUserId, creatorId);
    const config = myAiTestChatConfig();
    if (!config.enabled) return { enabled: false, started: false, remaining: 0, resetsAt: null };
    const mapping = await prisma.myAiTestChat.findUnique({ where: { ownerUserId_creatorId: { ownerUserId, creatorId } }, select: { generation: true, status: true, sessionId: true } });
    const now = new Date();
    const usageDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const resetsAt = new Date(usageDate.getTime() + 86_400_000).toISOString();
    return { enabled: true, started: Boolean(mapping?.sessionId), generation: mapping?.generation ?? 1, remaining: await this.remaining(creatorId, config), resetsAt };
  }

  @Post('start')
  async start(@Headers() headers: Record<string, string | undefined>, @Param('creatorId') creatorId: string) {
    const ownerUserId = userId(headers);
    const creator = await eligibleCreator(ownerUserId, creatorId);
    const config = myAiTestChatConfig();
    if (!config.enabled) unavailable('MY_AI_TEST_CHAT_UNAVAILABLE', 404);
    try {
      const { eros, row } = await ensureTestSession(ownerUserId, creator);
      if (!row.sessionId) unavailable('MY_AI_TEST_CHAT_SESSION_UNAVAILABLE');
      const page = await eros.history(row.erosUserId, row.sessionId, 50);
      const current = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true } });
      if (!matchesTestChatGeneration(current, row.generation) || current?.sessionId !== row.sessionId || !['ACTIVE', 'INACTIVE', 'WORLD_SUSPEND_PENDING'].includes(current.status)) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
      return { generation: row.generation, items: publicHistory(page.messages), nextCursor: page.messages.length === 50 ? encodeErosCursor(page.messages[0].id) : null, remaining: await this.remaining(creatorId, config) };
    } catch (error) { if (error instanceof HttpException) throw error; safeErosFailure(error); }
  }

  @Get('history')
  async history(@Headers() headers: Record<string, string | undefined>, @Param('creatorId') creatorId: string, @Query('before') before?: string) {
    const ownerUserId = userId(headers);
    const creator = await eligibleCreator(ownerUserId, creatorId);
    const config = myAiTestChatConfig();
    if (!config.enabled) unavailable('MY_AI_TEST_CHAT_UNAVAILABLE', 404);
    const row = await prisma.myAiTestChat.findUnique({ where: { ownerUserId_creatorId: { ownerUserId, creatorId } } });
    if (!row?.sessionId || !row.instanceId || !['ACTIVE', 'INACTIVE', 'WORLD_SUSPEND_PENDING'].includes(row.status)) return { generation: row?.generation ?? 1, items: [], nextCursor: null, remaining: await this.remaining(creatorId, config) };
    try {
      const page = await erosClient().history(row.erosUserId, row.sessionId, 50, decodeErosCursor(before));
      const current = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true } });
      if (current?.generation !== row.generation || current.sessionId !== row.sessionId || !['ACTIVE', 'INACTIVE', 'WORLD_SUSPEND_PENDING'].includes(current.status)) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
      return { generation: row.generation, items: publicHistory(page.messages), nextCursor: page.messages.length === 50 ? encodeErosCursor(page.messages[0].id) : null, remaining: await this.remaining(creatorId, config) };
    } catch (error) { if (error instanceof HttpException) throw error; safeErosFailure(error); }
  }

  @Post('messages')
  async send(@Headers() headers: Record<string, string | undefined>, @Param('creatorId') creatorId: string,
    @Body() body: { clientMessageId?: unknown; text?: unknown; generation?: unknown }) {
    const ownerUserId = userId(headers);
    const creator = await eligibleCreator(ownerUserId, creatorId);
    const config = myAiTestChatConfig();
    if (!config.enabled) unavailable('MY_AI_TEST_CHAT_UNAVAILABLE', 404);
    if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > MESSAGE_LIMIT || typeof body.clientMessageId !== 'string' || !validUuid(body.clientMessageId)) {
      throw new BadRequestException({ code: 'MY_AI_TEST_CHAT_REQUEST_INVALID' });
    }
    if (typeof body.generation !== 'number' || !Number.isSafeInteger(body.generation) || body.generation < 1) throw new BadRequestException({ code: 'MY_AI_TEST_CHAT_REQUEST_INVALID' });
    const { eros, row } = await ensureTestSession(ownerUserId, creator, body.generation);
    if (!row.sessionId || !row.instanceId) unavailable('MY_AI_TEST_CHAT_SESSION_UNAVAILABLE');
    const leaseToken = await acquireTestChatSendLease(ownerUserId, creatorId, row, config);
    const now = new Date();
    const usageDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    try {
      const reservation = await reserveMyAiTestChatTurn(prisma as any, {
        ownerUserId, creatorId, generation: row.generation, clientMessageId: body.clientMessageId,
        usageDate, dailyLimit: config.dailyLimit, totalDailyLimit: config.totalDailyLimit,
      });
      try {
        const active = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true, leaseToken: true } });
        if (!matchesTestChatGeneration(active, body.generation) || active?.sessionId !== row.sessionId || active.status !== 'ACTIVE' || active.leaseToken !== leaseToken) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
        const result = await eros.sendMessage(row.erosUserId, row.sessionId, body.clientMessageId, body.text, {
          creatorId: row.erosCreatorId, instanceId: row.instanceId,
      }, { worldEnrollment: config.fullWorldEnabled });
        await settleMyAiTestChatTurn(prisma as any, reservation.id, 'COMPLETED');
        const current = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true, leaseToken: true } });
        if (current?.generation !== row.generation || current.sessionId !== row.sessionId || current.status !== 'ACTIVE' || current.leaseToken !== leaseToken) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
        const remaining = await this.remaining(creatorId, config);
        return { generation: row.generation, item: { id: result.id, role: 'assistant', text: result.text, occurredAt: new Date().toISOString() }, remaining };
      } catch (error) {
        // Once Eros I/O may have started, keep the reservation charged. Even a
        // 409 duplicate_in_progress or a terminal failure may have incurred cost.
        // A retry uses the native (session, client_msg_id) idempotency contract.
        if (error instanceof ErosAdapterError && error.code === 'eros_duplicate_failed') unavailable('MY_AI_TEST_CHAT_TURN_TERMINAL', 409);
        if (error instanceof HttpException) throw error;
        safeErosFailure(error);
      }
    } catch (error) {
      if (error instanceof MyAiTestChatQuotaError) unavailable(error.code, error.code === 'MY_AI_TEST_CHAT_LIMIT' ? 429 : 409);
      throw error;
    } finally {
      await releaseTestChatSendLease(row, leaseToken).catch(() => undefined);
    }
  }

  @Post('reset')
  async reset(@Headers() headers: Record<string, string | undefined>, @Param('creatorId') creatorId: string,
    @Body() body: { resetRequestId?: unknown; generation?: unknown }) {
    const ownerUserId = userId(headers);
    const creator = await eligibleCreator(ownerUserId, creatorId);
    if (!myAiTestChatConfig().enabled) unavailable('MY_AI_TEST_CHAT_UNAVAILABLE', 404);
    if (typeof body?.resetRequestId !== 'string' || !validUuid(body.resetRequestId)) throw new BadRequestException({ code: 'MY_AI_TEST_CHAT_REQUEST_INVALID' });
    if (typeof body.generation !== 'number' || !Number.isSafeInteger(body.generation) || body.generation < 1) throw new BadRequestException({ code: 'MY_AI_TEST_CHAT_REQUEST_INVALID' });
    const expectedGeneration = body.generation;
    const resetRequestId = body.resetRequestId;
    const old = await mappingFor(ownerUserId, creatorId);
    const row = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`my-ai-test-chat-reset:${ownerUserId}:${creatorId}`}, 0))::text`;
      const current = await tx.myAiTestChat.findUniqueOrThrow({ where: { id: old.id } });
      if (current.lastResetRequestId === resetRequestId && current.generation === expectedGeneration + 1) return current;
      if (!matchesTestChatGeneration(current, expectedGeneration) || ['RESET_PENDING', 'ERASURE_PENDING', 'START_PENDING', 'WORLD_SUSPEND_PENDING'].includes(current.status) || (current.leaseExpiresAt && current.leaseExpiresAt > new Date())) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
      const currentTime = new Date();
      await reserveMyAiTestChatResetCapacity(tx, ownerUserId, currentTime, myAiTestChatConfig().maxDailyResets);
      const generation = current.generation + 1;
      const identity = myAiTestChatIdentityFor(ownerUserId, creatorId, generation);
      return tx.myAiTestChat.update({ where: { id: current.id }, data: {
        generation, status: 'RESET_PENDING', erosUserId: identity.erosUserId, erosCreatorId: identity.erosCreatorId, lastActivityAt: null,
        instanceId: null, sessionId: null,
        archivedErosUserId: current.erosUserId, archivedInstanceId: current.instanceId,
        archivedWorldEnrolled: current.lastActivityAt !== null,
        resetReservedAt: currentTime,
        lastResetRequestId: resetRequestId, leaseToken: null, leaseExpiresAt: null,
      } });
    }, { isolationLevel: 'ReadCommitted', maxWait: 2_000, timeout: 5_000 });
    try {
      const { row: fresh } = await ensureTestSession(ownerUserId, creator, row.generation);
      if (!fresh.sessionId) unavailable('MY_AI_TEST_CHAT_SESSION_UNAVAILABLE');
      const page = await erosClient().history(fresh.erosUserId, fresh.sessionId, 50);
      const current = await prisma.myAiTestChat.findUnique({ where: { id: fresh.id }, select: { generation: true, sessionId: true, status: true } });
      if (!matchesTestChatGeneration(current, fresh.generation) || current?.sessionId !== fresh.sessionId || current.status !== 'ACTIVE') unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
      return { generation: fresh.generation, items: publicHistory(page.messages), nextCursor: page.messages.length === 50 ? encodeErosCursor(page.messages[0].id) : null, remaining: await this.remaining(creatorId, myAiTestChatConfig()) };
    } catch (error) { if (error instanceof HttpException) throw error; safeErosFailure(error); }
  }

  private async remaining(creatorId: string, config: MyAiTestChatConfig): Promise<number> {
    const now = new Date();
    const usageDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const used = await prisma.myAiTestChatTurn.count({ where: { creatorId, usageDate, status: { in: ['RESERVED', 'COMPLETED'] } } });
    const globalUsed = await prisma.myAiTestChatTurn.count({ where: { usageDate, status: { in: ['RESERVED', 'COMPLETED'] } } });
    return Math.max(0, Math.min(config.dailyLimit - used, config.totalDailyLimit - globalUsed));
  }
}

function publicHistory(messages: Array<{ id: string; role: string; content: string; sent_at: string; client_msg_id?: string }>) {
  return messages.map((message) => ({
    id: message.id, role: message.role === 'user' ? 'user' : 'assistant',
    text: message.role === 'system_error' ? 'Message could not be processed. Please try again.' : message.content,
    occurredAt: message.sent_at,
    ...(message.client_msg_id ? { clientMessageId: message.client_msg_id } : {}),
  }));
}
