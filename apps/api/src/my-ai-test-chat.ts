import { archiveOwnerTestRelationship, isOwnerTestResetPair, reconcileOwnerTestGhostSends, verifyOwnerTestBackupProof } from './owner-test-relationship-reset.js';
import { hashCodexCredential, isCodexOwnerAllowed, parseCodexOwnerUserIds } from './codex-chat-auth.js';
import { isGpointOwnedErosMode, isGpointOwnedChatIdentity, isErosChatAllowed } from './eros-adapter.js';
import { isGpointMessageAgeEligible, loadGpointChatState } from './gpoint-chat-store.js';
import { uuidV5, erosGenomeIdentityFor } from './eros-adapter.js';
import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, Headers, HttpException, NotFoundException, Param, Post, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ErosAdapterError, erosIdentityFor, createErosEngineClient, decodeErosCursor, encodeErosCursor } from './eros-adapter.js';
import { erosGenomeNameNeedsSync } from './eros-genome-provisioning.js';
import { loadGpointAgeAssurance } from './gpoint-chat-store.js';
import { resolveSession } from './session.js';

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

export type MyAiTestChatConfig = { enabled: boolean; dailyLimit: number; totalDailyLimit: number; worldEnrollment: boolean | null };

const MAX_DAILY_RESETS = 100;

export function myAiTestChatConfig(env: NodeJS.ProcessEnv = process.env): MyAiTestChatConfig {
  const rawLimit = env.GPOINT_MY_AI_TEST_CHAT_DAILY_LIMIT ?? '';
  const parsedLimit = /^[1-9][0-9]{0,4}$/.test(rawLimit) ? Number(rawLimit) : 0;
  const dailyLimit = Number.isSafeInteger(parsedLimit) && parsedLimit <= MAX_DAILY_LIMIT ? parsedLimit : 0;
  const rawTotalLimit = env.GPOINT_MY_AI_TEST_CHAT_TOTAL_DAILY_LIMIT ?? '';
  const parsedTotalLimit = /^[1-9][0-9]{0,5}$/.test(rawTotalLimit) ? Number(rawTotalLimit) : 0;
  const totalDailyLimit = Number.isSafeInteger(parsedTotalLimit) && parsedTotalLimit <= 100_000 ? parsedTotalLimit : 0;
  const worldEnrollment = env.GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT === 'true' ? true
    : env.GPOINT_MY_AI_TEST_CHAT_WORLD_ENROLLMENT === 'false' ? false : null;
  return {
    enabled: env.GPOINT_MY_AI_TEST_CHAT_ENABLED === 'true' && env.EROS_ENABLED === 'true' && dailyLimit > 0 && totalDailyLimit > 0 && worldEnrollment === false,
    dailyLimit,
    totalDailyLimit,
    worldEnrollment,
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

/** Enforce the existing bounded reset policy under an owner-wide DB lock. */
export async function reserveMyAiTestChatResetCapacity(tx: any, ownerUserId: string, now: Date, maxDailyResets = MAX_DAILY_RESETS): Promise<void> {
  if (!GPOINT_ID.test(ownerUserId) || !Number.isSafeInteger(maxDailyResets) || maxDailyResets < 1 || !Number.isFinite(now.getTime())) {
    throw new Error('my_ai_test_chat_reset_reservation_invalid');
  }
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`my-ai-test-chat-reset-owner:${ownerUserId}`}, 0))::text`;
  const utcDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const completed = await tx.myAiTestChatArchive.count({ where: { ownerUserId, archivedAt: { gte: utcDay } } });
  // One mapping can represent at most one in-flight Reset per Creator. Pending
  // resets are reserved irrespective of start time, so retries cannot evade
  // today's cap after midnight.
  const pending = await tx.myAiTestChat.count({ where: { ownerUserId, status: 'RESET_PENDING' } });
  if (completed + pending >= maxDailyResets) unavailable('MY_AI_TEST_CHAT_RESET_LIMIT', 429);
}

const prisma = new PrismaClient();
const LEASE_MS = 300_000;
const MESSAGE_LIMIT = 4_000;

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
  // Private owner preview uses the existing Messages age-policy eligibility.
  // Subscriber history and disclosure acceptance remain gated in Creator Messages.
  if (!creator.profile?.erosGenomeId || !creator.profile.personaGenomeJson) {
    unavailable('MY_AI_TEST_CHAT_PERSONA_UPDATING', 409);
  }
  const job = await prisma.erosGenomeProvisioningJob.findUnique({ where: { creatorId: creator.id }, select: { creatorId: true } });
  if (!myAiTestChatGenomeReady(creator.id, creator.profile.erosGenomeId, creator.profile.personaGenomeJson, creator.displayName, Boolean(job))) unavailable('MY_AI_TEST_CHAT_PERSONA_UPDATING', 409);
  return { ...creator, genomeId: creator.profile.erosGenomeId };
}

function erosClient() {
  const client = createErosEngineClient();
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

async function archiveOldGeneration(eros: ReturnType<typeof createErosEngineClient> & {}, row: any, leaseToken: string) {
  if (!row.archivedErosUserId) return row;
  const oldGeneration = row.generation - 1;
  const expectedOld = myAiTestChatIdentityFor(row.ownerUserId, row.creatorId, oldGeneration);
  if (oldGeneration < 1 || expectedOld.erosUserId !== row.archivedErosUserId ||
      (row.archivedInstanceId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.archivedInstanceId))) {
    unavailable('MY_AI_TEST_CHAT_RESET_IDENTITY_INVALID', 409);
  }
  const sessions = await eros.sessions(row.archivedErosUserId);
  if (sessions.some((session) => session.channel !== 'text' || !session.instanceId)) unavailable('MY_AI_TEST_CHAT_RESET_IDENTITY_INVALID', 409);
  const instances = new Set(sessions.map((session) => session.instanceId as string));
  if (row.archivedInstanceId) instances.add(row.archivedInstanceId);
  if (instances.size > 1) unavailable('MY_AI_TEST_CHAT_RESET_IDENTITY_INVALID', 409);
  for (const instanceId of instances) await eros.archiveSessions(row.archivedErosUserId, instanceId);
  const cleared = await prisma.$transaction(async (tx) => {
    const current = await tx.myAiTestChat.findUnique({ where: { id: row.id }, select: { ownerUserId: true, creatorId: true, generation: true, status: true, archivedErosUserId: true, archivedInstanceId: true, leaseToken: true } });
    if (!current || current.generation !== row.generation || current.status !== 'RESET_PENDING' || current.leaseToken !== leaseToken || current.archivedErosUserId !== row.archivedErosUserId) return 0;
    await tx.myAiTestChatArchive.upsert({
      where: { ownerUserId_creatorId_generation: { ownerUserId: current.ownerUserId, creatorId: current.creatorId, generation: row.generation - 1 } },
      create: { ownerUserId: current.ownerUserId, creatorId: current.creatorId, generation: row.generation - 1, erosUserId: row.archivedErosUserId, instanceId: row.archivedInstanceId },
      update: { erosUserId: row.archivedErosUserId, instanceId: row.archivedInstanceId, archivedAt: new Date() },
    });
    const updated = await tx.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, status: 'RESET_PENDING', leaseToken, archivedErosUserId: row.archivedErosUserId },
      // Keep the retired instance pointer until a distinct instance for the
      // new UUIDv5 identity has been accepted and saved.
      data: { archivedErosUserId: null, status: 'START_PENDING' },
    });
    return updated.count;
  }, { isolationLevel: 'Serializable', maxWait: 2_000, timeout: 5_000 });
  if (cleared !== 1) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
  return { ...row, archivedErosUserId: null, status: 'START_PENDING' };
}

async function ensureTestSession(ownerUserId: string, creator: any, expectedGeneration?: number) {
  const eros = erosClient();
  let row = await mappingFor(ownerUserId, creator.id);
  if (expectedGeneration !== undefined && !matchesTestChatGeneration(row, expectedGeneration)) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
  if (row.status === 'ACTIVE' && row.instanceId && row.sessionId) return { eros, row };
  const now = new Date();
  const leaseToken = randomUUID();
  const lease = await prisma.myAiTestChat.updateMany({
    where: { id: row.id, generation: row.generation, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
    data: { leaseToken, leaseExpiresAt: new Date(now.getTime() + LEASE_MS), status: row.status === 'RESET_PENDING' ? 'RESET_PENDING' : 'START_PENDING' },
  });
  if (lease.count !== 1) unavailable('MY_AI_TEST_CHAT_START_IN_PROGRESS', 409);
  row = await prisma.myAiTestChat.findUniqueOrThrow({ where: { id: row.id } });
  if (row.leaseToken !== leaseToken || (expectedGeneration !== undefined && row.generation !== expectedGeneration)) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
  try {
    if (row.status === 'RESET_PENDING') row = await archiveOldGeneration(eros, row, leaseToken);
    const session = await eros.startSession(row.erosUserId, creator.genomeId);
    if (row.instanceId && row.instanceId !== session.instanceId) throw new ErosAdapterError('eros_test_chat_instance_mismatch', 409);
    if (row.archivedInstanceId && row.archivedInstanceId === session.instanceId) throw new ErosAdapterError('eros_test_chat_instance_reused', 409);
    const saved = await prisma.myAiTestChat.updateMany({
      where: { id: row.id, generation: row.generation, erosUserId: row.erosUserId, status: 'START_PENDING', leaseToken },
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
    const persisted = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, status: true } });
    if (persisted?.generation === row.generation && ['RESET_PENDING', 'START_PENDING', 'ACTIVE'].includes(persisted.status)) {
      await prisma.myAiTestChat.updateMany({
        where: { id: row.id, generation: row.generation, status: persisted.status, leaseToken },
        data: { leaseToken: null, leaseExpiresAt: null, status: persisted.status },
      });
    }
    if (error instanceof HttpException) throw error;
    throw error;
  }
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
      if (!matchesTestChatGeneration(current, row.generation) || current?.sessionId !== row.sessionId || current.status !== 'ACTIVE') unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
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
    if (!row?.sessionId || !row.instanceId || row.status !== 'ACTIVE') return { generation: row?.generation ?? 1, items: [], nextCursor: null, remaining: await this.remaining(creatorId, config) };
    try {
      const page = await erosClient().history(row.erosUserId, row.sessionId, 50, decodeErosCursor(before));
      const current = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true } });
      if (current?.generation !== row.generation || current.sessionId !== row.sessionId || current.status !== 'ACTIVE') unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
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
    const now = new Date();
    const usageDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    let reservation: { id: string; duplicate: boolean; generation: number };
    try {
      reservation = await reserveMyAiTestChatTurn(prisma as any, {
        ownerUserId, creatorId, generation: row.generation, clientMessageId: body.clientMessageId,
        usageDate, dailyLimit: config.dailyLimit, totalDailyLimit: config.totalDailyLimit,
      });
    } catch (error) {
      if (error instanceof MyAiTestChatQuotaError) unavailable(error.code, error.code === 'MY_AI_TEST_CHAT_LIMIT' ? 429 : 409);
      throw error;
    }
    try {
      const active = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true } });
      if (!matchesTestChatGeneration(active, body.generation) || active?.sessionId !== row.sessionId || active.status !== 'ACTIVE') unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
      const result = await eros.sendMessage(row.erosUserId, row.sessionId, body.clientMessageId, body.text, {
        creatorId: row.erosCreatorId, instanceId: row.instanceId,
      }, { worldEnrollment: false });
      await settleMyAiTestChatTurn(prisma as any, reservation.id, 'COMPLETED');
      const current = await prisma.myAiTestChat.findUnique({ where: { id: row.id }, select: { generation: true, sessionId: true, status: true } });
      if (current?.generation !== row.generation || current.sessionId !== row.sessionId || current.status !== 'ACTIVE') unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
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
  }

  // This route archives the ordinary relationship only for an explicitly opted-in
  // OWNER pair. The existing synthetic Test Chat reset remains unchanged.
  @Post('owner-relationship-reset')
  async resetOwnerRelationship(@Headers() headers: Record<string, string | undefined>, @Param('creatorId') creatorId: string,
    @Body() body: { requestId?: unknown; backupProof?: unknown }) {
    return this.resetVerifiedOwnerRelationship(userId(headers), creatorId, body);
  }

  // The protected VPS backup operator submits the signed proof directly. No
  // backup proof or signing key is returned to the MCP or Telegram.
  @Post('owner-relationship-reset/execute')
  async executeApprovedOwnerReset(@Param('creatorId') creatorId: string,
    @Body() body: { requestId?: unknown; backupProof?: unknown }) {
    if (typeof body?.requestId !== 'string' || !validUuid(body.requestId) || typeof body.backupProof !== 'string')
      throw new BadRequestException({ code: 'OWNER_TEST_RESET_INVALID' });
    const authorization = await prisma.codexDeviceAuthorization.findFirst({ where: {
      id: body.requestId, creatorId, purpose: 'OWNER_RELATIONSHIP_RESET',
      userId: { not: null }, consumedAt: null, expiresAt: { gt: new Date() },
    } });
    if (!authorization?.userId || authorization.sourceHash !== hashCodexCredential('owner-reset:' + authorization.userId))
      throw new UnauthorizedException();
    return this.resetVerifiedOwnerRelationship(authorization.userId, creatorId, body, async (scope) => {
      // Validate the fresh proof before claiming the one-use approval.
      verifyOwnerTestBackupProof(body.backupProof as string, scope, Date.now(), process.env.EROS_JWT_SECRET ?? '');
      const claimed = await prisma.codexDeviceAuthorization.updateMany({ where: {
        id: authorization.id, creatorId, userId: authorization.userId, purpose: 'OWNER_RELATIONSHIP_RESET',
        consumedAt: null, expiresAt: { gt: new Date() },
      }, data: { consumedAt: new Date() } });
      if (!claimed.count) throw new UnauthorizedException();
    });
  }

  private async resetVerifiedOwnerRelationship(ownerUserId: string, creatorId: string,
    body: { requestId?: unknown; backupProof?: unknown },
    claim?: (scope: { ownerUserId: string; creatorId: string; erosUserId: string; instanceId: string }) => Promise<void>) {
    if (!myAiTestChatConfig().enabled ||
        !isCodexOwnerAllowed(ownerUserId, parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS)) ||
        !isOwnerTestResetPair({ ownerUserId, creatorId }, process.env.GPOINT_OWNER_TEST_RESET_PAIRS)) {
      throw new NotFoundException({ code: 'OWNER_TEST_RESET_UNAVAILABLE' });
    }
    await eligibleCreator(ownerUserId, creatorId);
    const creator = await prisma.creator.findFirst({ where: { id: creatorId,
      profile: { status: 'APPROVED', isTestPersona: false }, owners: { some: { userId: ownerUserId, role: 'OWNER' } } }, select: { id: true } });
    if (!creator || !isGpointOwnedErosMode() || !isGpointOwnedChatIdentity(ownerUserId, creatorId) ||
        !isErosChatAllowed(ownerUserId, creatorId) ||
        !isGpointMessageAgeEligible(await loadGpointChatState(prisma, ownerUserId)) ||
        await prisma.gpointLegacyConversationFence.findFirst({ where: { userId: ownerUserId, creatorId }, select: { id: true } })) {
      throw new UnauthorizedException();
    }
    if (typeof body?.requestId !== 'string' || !validUuid(body.requestId) || typeof body.backupProof !== 'string') {
      throw new BadRequestException({ code: 'OWNER_TEST_RESET_INVALID' });
    }
    const mapping = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId: ownerUserId, creatorId } }, select: { instanceId: true },
    });
    if (!mapping) throw new NotFoundException({ code: 'OWNER_TEST_RESET_UNAVAILABLE' });
    const eros = erosClient();
    const identity = erosIdentityFor({ userId: ownerUserId, creatorId });
    const scope = { ownerUserId, creatorId, erosUserId: identity.userId, instanceId: mapping.instanceId };
    if (claim) await claim(scope);
    await reconcileOwnerTestGhostSends(prisma, eros, scope);
    try {
      return await archiveOwnerTestRelationship(prisma, eros, scope, body.requestId, body.backupProof,
        process.env.EROS_JWT_SECRET ?? '');
    } catch (error) {
      if (error instanceof ErosAdapterError) safeErosFailure(error);
      throw new HttpException({ code: 'OWNER_TEST_RESET_NOT_CONFIRMED' }, 409);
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
      if (!matchesTestChatGeneration(current, expectedGeneration) || current.status === 'RESET_PENDING' || current.status === 'START_PENDING' || (current.leaseExpiresAt && current.leaseExpiresAt > new Date())) unavailable('MY_AI_TEST_CHAT_RESET_STALE', 409);
      await reserveMyAiTestChatResetCapacity(tx, ownerUserId, new Date());
      const generation = current.generation + 1;
      const identity = myAiTestChatIdentityFor(ownerUserId, creatorId, generation);
      return tx.myAiTestChat.update({ where: { id: current.id }, data: {
        generation, status: 'RESET_PENDING', erosUserId: identity.erosUserId, erosCreatorId: identity.erosCreatorId,
        instanceId: null, sessionId: null,
        archivedErosUserId: current.erosUserId, archivedInstanceId: current.instanceId,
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
