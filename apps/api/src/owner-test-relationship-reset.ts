import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { confirmedErosGhost, type ErosEngineClient, type ErosSession } from './eros-adapter.js';

type Pair = { ownerUserId: string; creatorId: string };
type Scope = Pair & { erosUserId: string; instanceId: string };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const DOMAIN = 'gpoint-owner-test-backup/v1';
const MAX_AGE = 600_000;

export function isOwnerTestResetPair(pair: Pair, raw: string | undefined): boolean {
  if (!ID.test(pair.ownerUserId) || !ID.test(pair.creatorId) || !raw || raw.length > 32_768) return false;
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list) || list.length > 100) return false;
    if (!list.every(p => p && typeof p === 'object' && typeof p.ownerUserId === 'string' &&
      typeof p.creatorId === 'string' && ID.test(p.ownerUserId) && ID.test(p.creatorId))) return false;
    return list.some(p => p.ownerUserId === pair.ownerUserId && p.creatorId === pair.creatorId);
  } catch { return false; }
}

export function ownerTestSessionFingerprint(sessions: Pick<ErosSession, 'sessionId' | 'channel' | 'lastActiveAt'>[]): string {
  const rows = sessions.map(s => {
    const time = Date.parse(s.lastActiveAt);
    if (!UUID.test(s.sessionId) || !['text', 'voice', 'group'].includes(s.channel) || !Number.isSafeInteger(time)) throw Error('RESET_SESSION_INVALID');
    return [s.sessionId.toLowerCase(), s.channel, time] as const;
  }).sort((a, b) => a[0].localeCompare(b[0], 'en'));
  if (new Set(rows.map(r => r[0])).size !== rows.length) throw Error('RESET_SESSION_INVALID');
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function proofMac(payload: string, secret: string): Buffer {
  if (Buffer.byteLength(secret) < 32) throw Error('RESET_BACKUP_UNAVAILABLE');
  const key = createHmac('sha256', secret).update(DOMAIN).digest();
  return createHmac('sha256', key).update(payload).digest();
}

function validScope(s: Scope): boolean {
  return ID.test(s.ownerUserId) && ID.test(s.creatorId) && UUID.test(s.erosUserId) && UUID.test(s.instanceId);
}

/** Used by the protected backup operator and tests; never expose as an API. */
export function signOwnerTestBackupProof(scope: Scope, backupSha256: string, fingerprint: string, createdAt: number, secret: string): string {
  if (!validScope(scope) || !HASH.test(backupSha256) || !HASH.test(fingerprint) || !Number.isSafeInteger(createdAt)) throw Error('RESET_BACKUP_INVALID');
  const payload = Buffer.from(JSON.stringify([DOMAIN, scope.ownerUserId, scope.creatorId, scope.erosUserId,
    scope.instanceId, fingerprint, backupSha256, createdAt])).toString('base64url');
  return payload + '.' + proofMac(payload, secret).toString('base64url');
}

export function verifyOwnerTestBackupProof(proof: string, scope: Scope, now: number, secret: string) {
  if (!validScope(scope) || typeof proof !== 'string' || proof.length > 2048) throw Error('RESET_BACKUP_INVALID');
  const parts = proof.split('.');
  if (parts.length !== 2 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) throw Error('RESET_BACKUP_INVALID');
  const expected = proofMac(parts[0], secret);
  const supplied = Buffer.from(parts[1], 'base64url');
  if (supplied.toString('base64url') !== parts[1] || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw Error('RESET_BACKUP_INVALID');
  let values: unknown;
  try { values = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { throw Error('RESET_BACKUP_INVALID'); }
  if (!Array.isArray(values) || values.length !== 8 || values[0] !== DOMAIN ||
      values[1] !== scope.ownerUserId || values[2] !== scope.creatorId || values[3] !== scope.erosUserId ||
      values[4] !== scope.instanceId || typeof values[5] !== 'string' || !HASH.test(values[5]) ||
      typeof values[6] !== 'string' || !HASH.test(values[6]) || !Number.isSafeInteger(values[7]) ||
      values[7] > now || now - values[7] > MAX_AGE) throw Error('RESET_BACKUP_INVALID');
  return { fingerprint: values[5] as string, backupSha256: values[6] as string, createdAt: values[7] as number };
}

const RESET_PENDING = 'OWNER_TEST_RELATIONSHIP_RESET_PENDING';
const RESET_DONE = 'OWNER_TEST_RELATIONSHIP_RESET_DONE';
const RESET_ABORTED = 'OWNER_TEST_RELATIONSHIP_RESET_ABORTED';
const SEND_PENDING = 'OWNER_TEST_RELATIONSHIP_SEND_PENDING';
const SEND_DONE = 'OWNER_TEST_RELATIONSHIP_SEND_DONE';

type OwnerSendScope = { erosUserId: string; sessionId: string };
type OwnerDispatch = (scope: OwnerSendScope) => Promise<void>;

export async function withOwnerTestSend<T>(db: PrismaClient, pair: Pair,
  operation: (dispatch: OwnerDispatch) => Promise<T>, clientMessageId?: string): Promise<T> {
  const marker = await beginOwnerTestSend(db, pair, process.env.GPOINT_OWNER_TEST_RESET_PAIRS, clientMessageId);
  let dispatched = false;
  try {
    const result = await operation(async scope => {
      if (marker) {
        if (!clientMessageId || !UUID.test(clientMessageId) || !UUID.test(scope.erosUserId) || !UUID.test(scope.sessionId))
          throw Error('OWNER_SEND_SCOPE_INVALID');
        const bound = await db.productEvent.updateMany({ where: { id: marker, eventType: SEND_PENDING, entityId: clientMessageId },
          data: { metadataJson: { state: 'DISPATCHED', ...scope } } });
        if (bound.count !== 1) throw Error('OWNER_SEND_SCOPE_INVALID');
      }
      dispatched = true;
    });
    await finishOwnerTestSend(db, marker);
    return result;
  } catch (error) {
    // Uncertain external operations remain fenced until exact-ID reconciliation.
    if (!dispatched) await finishOwnerTestSend(db, marker);
    throw error;
  }
}

async function lockPair(tx: any, pair: Pair) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'owner-test-relationship:' + pair.ownerUserId + ':' + pair.creatorId}, 0))::text`;
}

/** Resolve only old, exactly correlated terminal ghosts. Never mutate financial records. */
export async function reconcileOwnerTestGhostSends(db: PrismaClient, eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
  scope: Scope, now = Date.now()) {
  const pair = { ownerUserId: scope.ownerUserId, creatorId: scope.creatorId };
  const rows = await db.productEvent.findMany({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId,
    eventType: SEND_PENDING, createdAt: { lte: new Date(now - 15 * 60_000) } } });
  for (const row of rows) {
    const meta = row.metadataJson as Record<string, unknown> | null;
    const client = row.entityId;
    if (!client || !UUID.test(client) || !meta || meta.state !== 'DISPATCHED' ||
        meta.erosUserId !== scope.erosUserId || typeof meta.sessionId !== 'string' || !UUID.test(meta.sessionId)) continue;
    const sessionId = meta.sessionId;
    const sessions = await eros.sessions(scope.erosUserId);
    if (!sessions.some(s => s.sessionId === sessionId && s.instanceId === scope.instanceId && s.channel === 'text') ||
        !await confirmedErosGhost(eros, scope.erosUserId, sessionId, client)) continue;
    await db.$transaction(async tx => {
      await lockPair(tx, pair);
      const current = await tx.productEvent.findFirst({ where: { id: row.id, userId: pair.ownerUserId,
        creatorId: pair.creatorId, eventType: SEND_PENDING, entityId: client } });
      const currentMeta = current?.metadataJson as Record<string, unknown> | null | undefined;
      if (!current || currentMeta?.state !== 'DISPATCHED' || currentMeta.erosUserId !== scope.erosUserId ||
          currentMeta.sessionId !== sessionId) return;
      const reservation = await tx.pointsReservation.findUnique({ where: { userId_clientMessageId: {
        userId: pair.ownerUserId, clientMessageId: client } } });
      if (reservation && (reservation.status !== 'RELEASED' || reservation.responseId || reservation.leaseToken)) return;
      const [referral, revenue, activity] = await Promise.all([
        tx.referralExchangeIntent.count({ where: { userId: pair.ownerUserId, clientMessageId: client } }),
        tx.creatorRevenueIntent.count({ where: { userId: pair.ownerUserId, clientMessageId: client } }),
        tx.creatorRevenueActivity.count({ where: { userId: pair.ownerUserId, clientMessageId: client } }),
      ]);
      if (referral || revenue || activity) return;
      await tx.productEvent.updateMany({ where: { id: row.id, eventType: SEND_PENDING, entityId: client },
        data: { eventType: SEND_DONE, metadataJson: { ...currentMeta, state: 'RECONCILED_GHOST' } } });
    });
  }
}

/** Mark opted-in sends before any Eros I/O. Uncertain failures remain pending. */
export async function beginOwnerTestSend(db: PrismaClient, pair: Pair, raw = process.env.GPOINT_OWNER_TEST_RESET_PAIRS, clientMessageId?: string): Promise<string | null> {
  if (!raw) return null;
  return db.$transaction(async tx => {
    await lockPair(tx, pair);
    const resetting = await tx.productEvent.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId, eventType: RESET_PENDING }, select: { id: true } });
    if (resetting) throw Error('OWNER_TEST_RESET_PENDING');
    if (!isOwnerTestResetPair(pair, raw)) return null;
    if (clientMessageId !== undefined && !UUID.test(clientMessageId)) throw Error('OWNER_SEND_SCOPE_INVALID');
    const event = await tx.productEvent.create({ data: { userId: pair.ownerUserId, creatorId: pair.creatorId, eventType: SEND_PENDING, ...(clientMessageId ? { entityId: clientMessageId } : {}) }, select: { id: true } });
    return event.id;
  });
}

export async function finishOwnerTestSend(db: PrismaClient, id: string | null) {
  if (id) await db.productEvent.updateMany({ where: { id, eventType: SEND_PENDING }, data: { eventType: SEND_DONE } });
}

type ResetEros = Pick<ErosEngineClient, 'sessions' | 'archiveSessions' | 'hasInstanceGroupMembership'>;

/** Call only after server-side owner, policy and mapping checks. */
export async function archiveOwnerTestRelationship(db: PrismaClient, eros: ResetEros, scope: Scope,
  requestId: string, proof: string, secret: string, now = Date.now()) {
  const started = Date.now();
  const dispatchToken = randomUUID();
  if (!UUID.test(requestId)) throw Error('RESET_REQUEST_INVALID');
  const previous = await db.productEvent.findFirst({ where: { userId: scope.ownerUserId, creatorId: scope.creatorId,
    entityId: requestId, eventType: { in: [RESET_PENDING, RESET_DONE] } } });
  const saved = previous?.metadataJson as Record<string, unknown> | null;
  const verificationTime = typeof saved?.proofCreatedAt === 'number' ? saved.proofCreatedAt : now;
  const verified = verifyOwnerTestBackupProof(proof, scope, verificationTime, secret);
  const pair = { ownerUserId: scope.ownerUserId, creatorId: scope.creatorId };
  // Persist the fence before external I/O. A crash leaves the pair blocked for an exact retry.
  await db.$transaction(async tx => {
    await lockPair(tx, pair);
    const prior = await tx.productEvent.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId,
      entityId: requestId, eventType: { in: [RESET_PENDING, RESET_DONE] } } });
    if (prior) return;
    if (await tx.productEvent.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId,
      eventType: { in: [RESET_PENDING, SEND_PENDING] } }, select: { id: true } }) ||
      await tx.pointsReservation.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId, status: 'RESERVED' }, select: { clientMessageId: true } })) throw Error('RESET_OPERATIONS_PENDING');
    const mapping = await tx.erosRelationshipMapping.findUnique({ where: { userId_creatorId: { userId: pair.ownerUserId, creatorId: pair.creatorId } }, select: { instanceId: true } });
    if (mapping?.instanceId !== scope.instanceId) throw Error('RESET_MAPPING_MISMATCH');
    const sessions = (await eros.sessions(scope.erosUserId)).filter(s => s.instanceId === scope.instanceId);
    if (!sessions.length || sessions.some(s => s.channel !== 'text') || ownerTestSessionFingerprint(sessions) !== verified.fingerprint) throw Error('RESET_SESSION_CHANGED');
    if (await eros.hasInstanceGroupMembership(scope.erosUserId, scope.instanceId)) throw Error('RESET_GROUP_ACTIVE');
    const previousContext = await tx.contentAwarenessConversation.findUnique({ where: { userId_creatorId: { userId: pair.ownerUserId, creatorId: pair.creatorId } } });
    await tx.productEvent.create({ data: { userId: pair.ownerUserId, creatorId: pair.creatorId, eventType: RESET_PENDING,
      entityId: requestId, metadataJson: { instanceId: scope.instanceId, backupSha256: verified.backupSha256, fingerprint: verified.fingerprint, proofCreatedAt: verified.createdAt,
        previousPostId: previousContext?.postId ?? null, previousUpdatedAt: previousContext?.updatedAt.toISOString() ?? null } } });
  }, { maxWait: 5_000, timeout: 300_000 });
  // Commit dispatch intent before the irreversible external call. The same pair
  // lock serializes retries and prevents an old request from archiving a new session.
  const canDispatch = await db.$transaction(async tx => {
    await lockPair(tx, pair);
    const event = await tx.productEvent.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId,
      entityId: requestId, eventType: { in: [RESET_PENDING, RESET_DONE] } } });
    if (!event) throw Error('RESET_STATE_INVALID');
    const meta = event.metadataJson as Record<string, unknown> | null;
    if (!meta || meta.instanceId !== scope.instanceId || meta.backupSha256 !== verified.backupSha256 || meta.fingerprint !== verified.fingerprint) throw Error('RESET_STATE_INVALID');
    if (event.eventType === RESET_DONE || meta.dispatched === true) return true;
    const sessions = (await eros.sessions(scope.erosUserId)).filter(s => s.instanceId === scope.instanceId);
    const context = await tx.contentAwarenessConversation.findUnique({ where: { userId_creatorId: { userId: pair.ownerUserId, creatorId: pair.creatorId } } });
    if (!sessions.length || sessions.some(s => s.channel !== 'text') || ownerTestSessionFingerprint(sessions) !== verified.fingerprint ||
        (context?.postId ?? null) !== meta.previousPostId || (context?.updatedAt.toISOString() ?? null) !== meta.previousUpdatedAt) {
      await tx.productEvent.update({ where: { id: event.id }, data: { eventType: RESET_ABORTED } });
      return false;
    }
    await tx.productEvent.update({ where: { id: event.id }, data: { metadataJson: { ...meta, dispatched: true, dispatchToken } as any } });
    return true;
  }, { maxWait: 5_000, timeout: 300_000 });
  if (!canDispatch) throw Error('RESET_SESSION_CHANGED');
  return db.$transaction(async tx => {
    await lockPair(tx, pair);
    const event = await tx.productEvent.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId,
      entityId: requestId, eventType: { in: [RESET_PENDING, RESET_DONE] } } });
    if (!event) throw Error('RESET_STATE_INVALID');
    const meta = event.metadataJson as Record<string, unknown> | null;
    if (!meta || meta.instanceId !== scope.instanceId || meta.backupSha256 !== verified.backupSha256 || meta.fingerprint !== verified.fingerprint) throw Error('RESET_STATE_INVALID');
    if (event.eventType === RESET_DONE) return { status: 'completed' as const };
    const mapping = await tx.erosRelationshipMapping.findUnique({ where: { userId_creatorId: { userId: pair.ownerUserId, creatorId: pair.creatorId } }, select: { instanceId: true } });
    if (mapping?.instanceId !== scope.instanceId ||
      await tx.productEvent.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId, eventType: SEND_PENDING }, select: { id: true } }) ||
      await tx.pointsReservation.findFirst({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId, status: 'RESERVED' }, select: { clientMessageId: true } })) throw Error('RESET_OPERATIONS_PENDING');
    const sessions = (await eros.sessions(scope.erosUserId)).filter(s => s.instanceId === scope.instanceId);
    if (meta.dispatched !== true || sessions.some(s => s.channel !== 'text') ||
        (sessions.length > 0 && ownerTestSessionFingerprint(sessions) !== verified.fingerprint)) throw Error('RESET_SESSION_CHANGED');
    const contextBefore = await tx.contentAwarenessConversation.findUnique({ where: { userId_creatorId: { userId: pair.ownerUserId, creatorId: pair.creatorId } } });
    if ((contextBefore?.postId ?? null) !== meta.previousPostId || (contextBefore?.updatedAt.toISOString() ?? null) !== meta.previousUpdatedAt) throw Error('RESET_CONTEXT_CHANGED');
    if (sessions.length) {
      // Another invocation may have sent the request or lost its response.
      // Do not issue a second destructive call while that outcome is unknown.
      if (meta.dispatchToken !== dispatchToken) return { status: 'pending' as const };
      if (await eros.hasInstanceGroupMembership(scope.erosUserId, scope.instanceId)) throw Error('RESET_GROUP_ACTIVE');
      // Old proofs may reconcile an already archived relationship, but must
      // never authorize a new destructive call after the freshness window.
      verifyOwnerTestBackupProof(proof, scope, now + Date.now() - started, secret);
      await eros.archiveSessions(scope.erosUserId, scope.instanceId);
    }
    if ((await eros.sessions(scope.erosUserId)).some(s => s.instanceId === scope.instanceId)) throw Error('RESET_ARCHIVE_UNCONFIRMED');
    const context = await tx.contentAwarenessConversation.findUnique({ where: { userId_creatorId: { userId: pair.ownerUserId, creatorId: pair.creatorId } } });
    if ((context?.postId ?? null) !== meta.previousPostId || (context?.updatedAt.toISOString() ?? null) !== meta.previousUpdatedAt) throw Error('RESET_CONTEXT_CHANGED');
    if (context) await tx.contentAwarenessConversation.deleteMany({ where: { userId: pair.ownerUserId, creatorId: pair.creatorId, postId: context.postId } });
    await tx.productEvent.update({ where: { id: event.id }, data: { eventType: RESET_DONE, metadataJson: { ...meta, dispatched: true } as any } });
    return { status: 'completed' as const };
  }, { maxWait: 5_000, timeout: 1_000_000 });
}
