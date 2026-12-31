import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CURRENT_EROS_CHARACTER_VERSION, EROS_CHARACTER_VERSIONS, type ErosCharacterCard } from '../../../packages/contracts/src/persona-genome.js';
import { SignJWT } from 'jose';
import { Prisma } from '@prisma/client';
import { erosMessageUuid, erosMessageUlid } from './eros-message-identity.js';
import { GPOINT_EROS_RESPONSE_PROMPT_TRAITS } from './eros-response-prompt.js';
import { signBridgeIdentity } from './eros-worker-contract.js';
import { createErosWorldEnrollment, type ErosWorldEnrollment } from './eros-world-enrollment.js';

const USER_NAMESPACE = 'b92c2772-7534-5a7c-8eed-ec08e0a9c45b';
const CREATOR_NAMESPACE = 'c9568a43-7e99-58a2-a41e-50e031eac7bc';
const RELATIONSHIP_NAMESPACE = '8a275e5e-c6dd-5d56-9dc8-d5642d06d9d0';
const EROS_GENOME_NAMESPACE = '63cb8c6b-8b46-5c13-b3d6-c1df307b6f83';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GPOINT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_REPLY_CHARS = 4_096;
const MAX_STREAM_BYTES = 128 * 1024;
const MAX_EROS_REQUEST_TIMEOUT_MS = 240_000;
const EROS_MEMORY_SCOPES = new Set(['full', 'neutral_and_relationship', 'relationship_only', 'neutral_only', 'insights_only', 'none']);
export type ErosMemoryScope = 'full' | 'neutral_and_relationship' | 'relationship_only' | 'neutral_only' | 'insights_only' | 'none';
export function isErosMemoryScope(value: unknown): value is ErosMemoryScope {
  return typeof value === 'string' && EROS_MEMORY_SCOPES.has(value);
}

export interface ErosIdentity {
  userId: string;
  creatorId: string;
  relationshipId: string;
}

function uuidBytes(value: string): Buffer {
  return Buffer.from(value.replaceAll('-', ''), 'hex');
}

/** Deterministic RFC 4122 UUIDv5. GPoint ids never leave this server-side mapping. */
export function uuidV5(namespace: string, name: string): string {
  if (!UUID_PATTERN.test(namespace) || !name) throw new Error('eros_identity_input_invalid');
  const hash = createHash('sha1').update(Buffer.concat([uuidBytes(namespace), Buffer.from(name, 'utf8')])).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function erosIdentityFor(input: { userId: string; creatorId: string; testPersona?: boolean }): ErosIdentity {
  if (!input.userId || !input.creatorId) throw new Error('eros_identity_input_invalid');
  return {
    userId: uuidV5(USER_NAMESPACE, input.testPersona ? `test-persona\0${input.userId}\0${input.creatorId}` : input.userId),
    creatorId: uuidV5(CREATOR_NAMESPACE, input.creatorId),
    relationshipId: uuidV5(RELATIONSHIP_NAMESPACE, `${input.userId}\0${input.creatorId}`),
  };
}

export function erosGenomeIdentityFor(creatorId: string): string {
  if (!GPOINT_ID_PATTERN.test(creatorId)) throw new ErosAdapterError('eros_identity_invalid', 400);
  return uuidV5(EROS_GENOME_NAMESPACE, creatorId);
}

export type ErosGenomeCard = ErosCharacterCard;

const CHARACTER_VERSIONS = new Set<string>(EROS_CHARACTER_VERSIONS);
const CHARACTER_TOP_KEYS = new Set(['spec', 'spec_version', 'data']);
const CHARACTER_DATA_KEYS = new Set(['name', 'system_prompt', 'tip_personality', 'art_metadata']);

/** Validate and normalize the official Eros Character v1–v1.7.3 document without interpreting personality semantics. */
export function parseErosGenomeCard(value: unknown): ErosGenomeCard {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ErosAdapterError('eros_genome_card_invalid', 400);
  const card = value as Record<string, any>;
  if (Object.keys(card).some((key) => !CHARACTER_TOP_KEYS.has(key)) || card.spec !== 'eros-character' || !CHARACTER_VERSIONS.has(card.spec_version) || !card.data || typeof card.data !== 'object' || Array.isArray(card.data)) throw new ErosAdapterError('eros_genome_card_invalid', 400);
  const data = card.data as Record<string, any>;
  if (Object.keys(data).some((key) => !CHARACTER_DATA_KEYS.has(key)) || typeof data.name !== 'string' || !data.name.trim() || typeof data.system_prompt !== 'string' || !data.system_prompt.trim() || (data.tip_personality != null && typeof data.tip_personality !== 'string') || (data.art_metadata != null && (typeof data.art_metadata !== 'object' || Array.isArray(data.art_metadata)))) throw new ErosAdapterError('eros_genome_card_invalid', 400);
  const normalized = { spec: 'eros-character' as const, spec_version: card.spec_version as ErosGenomeCard['spec_version'], data: { name: data.name.trim(), system_prompt: data.system_prompt.trim(), tip_personality: data.tip_personality ?? null, art_metadata: data.art_metadata ?? {} } };
  if (new TextEncoder().encode(JSON.stringify(normalized)).byteLength > 64 * 1024) throw new ErosAdapterError('eros_genome_card_too_large', 413);
  return normalized;
}

export function erosGenomeCardFor(displayName: string): ErosGenomeCard {
  const name = typeof displayName === 'string' ? displayName.trim().slice(0, 160) : '';
  if (!name) throw new ErosAdapterError('eros_genome_card_invalid', 400);
  return {
    spec: 'eros-character',
    spec_version: CURRENT_EROS_CHARACTER_VERSION,
    data: {
      name,
      system_prompt: 'You are a creator on GPoint. Speak naturally and respectfully. Do not invent personal facts; ask when information is missing. Respect applicable safety and privacy rules.',
      tip_personality: null,
      art_metadata: {},
    },
  };
}

function csvIds(value: string | undefined): Set<string> {
  return new Set((value ?? '').split(',').map((item) => item.trim()).filter(Boolean));
}

function exactSingleUuid(value: string | undefined): string | null {
  const values = (value ?? '').split(',').map((item) => item.trim());
  if (values.length !== 1 || !UUID_PATTERN.test(values[0])) return null;
  return values[0].toLowerCase();
}

export function exactErosPilotPair(env: NodeJS.ProcessEnv = process.env): { userId: string; creatorId: string } | null {
  if (env.EROS_ENABLED !== 'true' || env.EROS_DATA_MODE !== 'synthetic') return null;
  const production = env.NODE_ENV === 'production';
  if (production && env.EROS_PRODUCTION_TEST_MODE !== 'true') return null;
  if (!production && !['development', 'test'].includes(env.NODE_ENV ?? '')) return null;
  const userId = exactSingleUuid(production ? env.EROS_PRODUCTION_TEST_USER_IDS : env.EROS_TEST_USER_IDS);
  const creatorId = exactSingleUuid(production ? env.EROS_PRODUCTION_TEST_CREATOR_IDS : env.EROS_TEST_CREATOR_IDS);
  if (!userId || !creatorId) return null;
  if (!production && !isLocalSandboxDatabaseUrl(env.DATABASE_URL)) return null;
  return { userId, creatorId };
}

export function isGpointOwnedErosMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'production' && env.EROS_ENABLED === 'true' && env.EROS_DATA_MODE === 'gpoint-owned' &&
    Boolean(env.GPOINT_CHAT_POLICY_TENANT_ID && UUID_PATTERN.test(env.GPOINT_CHAT_POLICY_TENANT_ID));
}

export function isGpointOwnedChatIdentity(userId: string, creatorId: string): boolean {
  // GPoint's persisted user and creator IDs are CUIDs. They are mapped to
  // UUIDv5 inside erosIdentityFor and must not be mistaken for Eros UUIDs.
  return GPOINT_ID_PATTERN.test(userId) && GPOINT_ID_PATTERN.test(creatorId);
}

/** Eros is available only to exact synthetic identity allowlists; production requires a separate pilot gate. */
export function isErosChatAllowed(userId: string, creatorId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (isGpointOwnedErosMode(env)) return isGpointOwnedChatIdentity(userId, creatorId);
  const pair = exactErosPilotPair(env);
  return Boolean(pair && pair.userId === userId.toLowerCase() && pair.creatorId === creatorId.toLowerCase());
}

export function isSyntheticErosPair(
  user: { telegramUsername?: string | null },
  creator: { slug: string; profileStatus: string },
): boolean {
  return typeof user.telegramUsername === 'string' && /^eros_test_[a-z0-9_]{2,32}$/i.test(user.telegramUsername) &&
    /^eros-test-[a-z0-9-]{2,48}$/i.test(creator.slug) && creator.profileStatus === 'APPROVED';
}

export function erosTestCreatorIds(env: NodeJS.ProcessEnv = process.env): string[] {
  const allowlist = env.NODE_ENV === 'production' ? env.EROS_PRODUCTION_TEST_CREATOR_IDS : env.EROS_TEST_CREATOR_IDS;
  const exact = exactSingleUuid(allowlist);
  return exact ? [exact] : [];
}

function isLocalSandboxDatabaseUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    const database = decodeURIComponent(url.pathname.replace(/^\//, '')).toLowerCase();
    return ['postgres:', 'postgresql:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '::1', 'host.docker.internal', 'postgres', 'gpoint-eros-db'].includes(url.hostname.toLowerCase()) &&
      /(?:^|[_-])(test|local|sandbox|eros)(?:$|[_-])/.test(database);
  } catch { return false; }
}

export interface ErosCreatorProfile {
  id: string;
  displayName: string;
  genomeId?: string | null;
  testPersona?: boolean;
}

export interface ErosRelationshipMappingStore {
  getInstanceId(userId: string, creatorId: string): Promise<string | null>;
  saveInstanceId(userId: string, creatorId: string, instanceId: string): Promise<void>;
}

/** Resolve an instance mapping from GPoint-owned state; never query Eros tables. */
export async function resolveErosRelationshipInstanceId(
  store: ErosRelationshipMappingStore,
  userId: string,
  creatorId: string,
): Promise<string | null> {
  if (!userId || !creatorId) throw new ErosAdapterError('eros_identity_input_invalid', 400);
  const instanceId = await store.getInstanceId(userId, creatorId);
  if (instanceId === null) return null;
  if (typeof instanceId !== 'string' || !UUID_PATTERN.test(instanceId)) throw new ErosAdapterError('eros_relationship_invalid');
  return instanceId;
}

export async function prepareErosRelationship(
  client: Pick<ErosEngineClient, 'startSession'>,
  store: ErosRelationshipMappingStore,
  input: { userId: string; creator: ErosCreatorProfile },
): Promise<{ identity: ErosIdentity; session: { sessionId: string; instanceId: string } }> {
  const identity = erosIdentityFor({ userId: input.userId, creatorId: input.creator.id, testPersona: input.creator.testPersona });
  const mappedInstanceId = await resolveErosRelationshipInstanceId(store, input.userId, input.creator.id);
  const genomeId = input.creator.genomeId;
  if (!mappedInstanceId && (typeof genomeId !== 'string' || !UUID_PATTERN.test(genomeId))) {
    throw new ErosAdapterError('eros_persona_not_provisioned');
  }
  const session = await client.startSession(identity.userId, genomeId, mappedInstanceId ?? undefined);
  if (mappedInstanceId && session.instanceId !== mappedInstanceId) {
    throw new ErosAdapterError('eros_relationship_mismatch');
  }
  identity.relationshipId = session.instanceId;
  if (!mappedInstanceId) await store.saveInstanceId(input.userId, input.creator.id, session.instanceId);
  return { identity, session };
}

export class ErosAdapterError extends Error {
  constructor(readonly code: string, readonly status = 503) {
    super(code);
    this.name = 'ErosAdapterError';
  }
}

interface ErosClientOptions {
  baseUrl: string;
  jwtSecret: string;
  workerSigningSecret?: string;
  workerTenantId?: string;
  genomeWriteSecret?: string;
  worldEnrollment?: ErosWorldEnrollment;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ErosStartResponse {
  session_id?: unknown;
  instance_id?: unknown;
  persona_name?: unknown;
}

export interface ErosHistoryReaction { emoji: string; reacted_at: string; }

/** Reactions are optional, untrusted history metadata; malformed data must not break chat. */
export function parseErosHistoryReaction(value: unknown): ErosHistoryReaction | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { emoji, reacted_at } = value as Record<string, unknown>;
  if (typeof emoji !== 'string' || emoji.length > 64 || typeof reacted_at !== 'string' ||
      !Number.isFinite(Date.parse(reacted_at))) return;
  // A single emoji grapheme: pictograph (including ZWJ/modifiers), flag or keycap.
  if (!/^(?:\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?)*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)$/u.test(emoji)) return;
  return { emoji, reacted_at };
}

export class ErosGhostedError extends ErosAdapterError {
  constructor() { super('eros_ghosted'); }
}

export interface ErosHistoryMessage {
  id: string;
  role: string;
  content: string;
  sent_at: string;
  read_at?: string;
  client_msg_id?: string;
  reaction?: ErosHistoryReaction;
  turn?: { status: 'pending' | 'answered' | 'ghosted' | 'failed'; mergedInto?: string };
}

/** A ghost is terminal only when Eros history identifies this exact unmerged user turn. */
export async function confirmedErosGhost(
  eros: Pick<ErosEngineClient, 'history'>, userId: string, sessionId: string, clientMessageId: string,
): Promise<boolean> {
  let before: string | undefined;
  for (let page = 0; page < 20; page++) {
    let history: ErosHistoryPage;
    try { history = await eros.history(userId, sessionId, 50, before); }
    catch { throw new ErosAdapterError('eros_turn_unconfirmed'); }
    const matches = history.messages.filter(m => m.role === 'user' && m.client_msg_id === clientMessageId);
    if (matches.length) return matches.length === 1 && matches[0].turn?.status === 'ghosted' && !matches[0].turn.mergedInto;
    const first = history.messages[0];
    if (!first || history.messages.length < 50 || first.id === before) return false;
    before = first.id;
  }
  return false;
}

export interface ErosHistoryPage {
  messages: ErosHistoryMessage[];
  total: number;
}

export interface ErosSession {
  sessionId: string;
  instanceId: string | null;
  lastActiveAt: string;
  channel: 'text' | 'voice' | 'group';
}

export interface ErosAssistantMessageStateStore {
  createMany(args: { data: Array<{ userId: string; creatorId: string; sessionId: string; messageId: string; readAt: Date | null }>; skipDuplicates: boolean }): Promise<{ count: number }>;
  findMany(args: { where: { userId: string; creatorId: string; sessionId: string; messageId?: { in: string[] } }; select?: { messageId?: boolean; readAt?: boolean } }): Promise<Array<{ messageId: string; readAt?: Date | null }>>;
  updateMany(args: { where: { userId: string; creatorId: string; sessionId: string; messageId: { in: string[] }; readAt: null }; data: { readAt: Date } }): Promise<{ count: number }>;
  groupBy(args: { by: ['creatorId', 'sessionId']; where: { userId: string; readAt: null; OR: Array<{ creatorId: string; sessionId: string }> }; _count: { _all: true } }): Promise<Array<{ creatorId: string; sessionId: string; _count: { _all: number } }>>;
}

export interface ErosAssistantMessageStateDatabase {
  erosAssistantMessageState: ErosAssistantMessageStateStore;
  $executeRaw(query: Prisma.Sql): Promise<number>;
}

function assertMessageStateIdentity(userId: string, creatorId: string, sessionId: string): void {
  if (!userId || !creatorId || !UUID_PATTERN.test(sessionId)) throw new ErosAdapterError('eros_identity_invalid', 400);
}

/** Persist only Eros message identifiers/read timestamps in GPoint; never copy message content. */
export async function recordErosAssistantMessage(
  db: ErosAssistantMessageStateDatabase,
  userId: string,
  creatorId: string,
  sessionId: string,
  messageId: string,
): Promise<void> {
  assertMessageStateIdentity(userId, creatorId, sessionId);
  if (!MESSAGE_ID_PATTERN.test(messageId)) throw new ErosAdapterError('eros_response_invalid');
  const canonicalId = erosMessageUuid(messageId) ?? messageId;
  await db.erosAssistantMessageState.createMany({
    data: [{ userId, creatorId, sessionId, messageId: canonicalId, readAt: null }],
    skipDuplicates: true,
  });
}

/** Index assistant IDs observed through stock Eros history; bodies remain in Eros only. */
export async function syncErosAssistantMessageStates(
  db: ErosAssistantMessageStateDatabase,
  userId: string,
  creatorId: string,
  sessionId: string,
  messages: ErosHistoryMessage[],
): Promise<void> {
  assertMessageStateIdentity(userId, creatorId, sessionId);
  const data = messages.filter((message) => message.role === 'assistant').map((message) => {
    if (!MESSAGE_ID_PATTERN.test(message.id) || !Number.isFinite(Date.parse(message.sent_at))) throw new ErosAdapterError('eros_response_invalid');
    const readAt = message.read_at === undefined ? null : new Date(message.read_at);
    if (readAt !== null && !Number.isFinite(readAt.getTime())) throw new ErosAdapterError('eros_response_invalid');
    return { userId, creatorId, sessionId, messageId: message.id, readAt };
  });
  if (!data.length) return;
  await db.erosAssistantMessageState.createMany({ data, skipDuplicates: true });
  // Only history-confirmed UUIDs can identify a legacy ULID in this exact scope.
  const pairs = [...new Set(data.map(row => row.messageId))].flatMap(id => {
    const uuid = erosMessageUuid(id), ulid = erosMessageUlid(id);
    return uuid && ulid ? [Prisma.sql`(${ulid}::text, ${uuid}::text)`] : [];
  });
  if (!pairs.length) return;
  // Lock the legacy rows, merge readAt into the canonical row, then remove only
  // those proven duplicates in one PostgreSQL statement. Concurrent reads retain readAt.
  await db.$executeRaw(Prisma.sql`
    WITH pairs("legacyId", "canonicalId") AS (VALUES ${Prisma.join(pairs)}),
    legacy AS MATERIALIZED (
      SELECT s.*, p."canonicalId" FROM "ErosAssistantMessageState" s
      JOIN pairs p ON s."messageId" = p."legacyId"
      WHERE s."userId" = ${userId} AND s."creatorId" = ${creatorId} AND s."sessionId" = ${sessionId}::uuid
      ORDER BY s."messageId" FOR UPDATE OF s
    ), merged AS (
      INSERT INTO "ErosAssistantMessageState" ("userId", "creatorId", "sessionId", "messageId", "readAt")
      SELECT "userId", "creatorId", "sessionId", "canonicalId", "readAt" FROM legacy
      ON CONFLICT ("userId", "creatorId", "sessionId", "messageId") DO UPDATE
        SET "readAt" = COALESCE("ErosAssistantMessageState"."readAt", EXCLUDED."readAt")
      RETURNING "messageId"
    )
    DELETE FROM "ErosAssistantMessageState" s USING legacy l, merged m
    WHERE s."userId" = l."userId" AND s."creatorId" = l."creatorId" AND s."sessionId" = l."sessionId"
      AND s."messageId" = l."messageId" AND m."messageId" = l."canonicalId"
  `);
}

export async function markErosAssistantMessagesRead(
  db: ErosAssistantMessageStateDatabase,
  userId: string,
  creatorId: string,
  sessionId: string,
  messageIds: string[],
): Promise<string[]> {
  assertMessageStateIdentity(userId, creatorId, sessionId);
  if (!Array.isArray(messageIds) ||
      messageIds.length < 1 || messageIds.length > 100 || new Set(messageIds).size !== messageIds.length ||
      !messageIds.every((id) => MESSAGE_ID_PATTERN.test(id))) {
    throw new ErosAdapterError('eros_read_request_invalid', 400);
  }
  const rows = await db.erosAssistantMessageState.findMany({
    where: { userId, creatorId, sessionId, messageId: { in: messageIds } },
    select: { messageId: true },
  });
  if (rows.length !== messageIds.length || rows.some((row) => !messageIds.includes(row.messageId))) {
    throw new ErosAdapterError('eros_read_messages_not_owned', 404);
  }
  await db.erosAssistantMessageState.updateMany({
    where: { userId, creatorId, sessionId, messageId: { in: messageIds }, readAt: null },
    data: { readAt: new Date() },
  });
  return messageIds;
}

// A signed continuation keeps bounded history scans resumable without storing
// conversation bodies or introducing a new database table.
function readCursorSignature(scope: string[], before: string, secret: string): Buffer {
  if (Buffer.byteLength(secret) < 32) throw new ErosAdapterError('eros_read_cursor_not_configured');
  return createHmac('sha256', secret).update('gpoint-read-through-v1\0').update(JSON.stringify([...scope, before])).digest();
}
function encodeReadCursor(scope: string[], before: string, secret: string): string {
  return before + '.' + readCursorSignature(scope, before, secret).toString('base64url');
}
function decodeReadCursor(cursor: string, scope: string[], secret: string): string {
  const match = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/.exec(cursor);
  if (!match) throw new ErosAdapterError('eros_read_cursor_invalid', 400);
  const [, before, signature] = match;
  const supplied = Buffer.from(signature, 'base64url');
  const expected = readCursorSignature(scope, before, secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new ErosAdapterError('eros_read_cursor_invalid', 400);
  return before;
}

/** Acknowledge only incoming messages at or before an owned Eros anchor. */
export async function markErosAssistantMessagesReadThrough(
  db: ErosAssistantMessageStateDatabase, eros: Pick<ErosEngineClient, 'history'>,
  userId: string, creatorId: string, sessionId: string, erosUserId: string,
  throughMessageId: string, secret: string, cursor?: string,
): Promise<{ throughMessageId: string; complete: boolean; nextCursor: string | null }> {
  assertMessageStateIdentity(userId, creatorId, sessionId);
  if (!MESSAGE_ID_PATTERN.test(throughMessageId)) throw new ErosAdapterError('eros_read_request_invalid', 400);
  if (Buffer.byteLength(secret) < 32) throw new ErosAdapterError('eros_read_cursor_not_configured');
  const scope = [userId, creatorId, sessionId, throughMessageId];
  let before: string;
  if (cursor !== undefined) before = decodeReadCursor(cursor, scope, secret);
  else {
    // Resolve the anchor in this session, including outgoing messages.
    // Older clients may still hold the SSE ULID. Eros history expects a UUID.
    const anchorId = erosMessageUuid(throughMessageId) ?? throughMessageId;
    const page = await eros.history(erosUserId, sessionId, 1, undefined, anchorId);
    if (page.messages.length !== 1 || page.messages[0].id !== anchorId) throw new ErosAdapterError('eros_read_messages_not_owned', 404);
    await syncErosAssistantMessageStates(db, userId, creatorId, sessionId, page.messages);
    if (page.messages[0].role === 'assistant') await db.erosAssistantMessageState.updateMany({
      where: { userId, creatorId, sessionId, messageId: { in: [anchorId] }, readAt: null }, data: { readAt: new Date() },
    });
    before = anchorId;
  }
  // Return progress after each page so a later network failure can resume.
  const page = await eros.history(erosUserId, sessionId, 50, before);
  if (page.messages.some(message => message.id === before)) throw new ErosAdapterError('eros_response_invalid');
  await syncErosAssistantMessageStates(db, userId, creatorId, sessionId, page.messages);
  const ids = page.messages.filter(message => message.role === 'assistant').map(message => message.id);
  if (ids.length) await db.erosAssistantMessageState.updateMany({
    where: { userId, creatorId, sessionId, messageId: { in: ids }, readAt: null }, data: { readAt: new Date() },
  });
  if (page.messages.length < 50) return { throughMessageId, complete: true, nextCursor: null };
  const next = page.messages[0]?.id;
  if (!next || next === before) throw new ErosAdapterError('eros_response_invalid');
  return { throughMessageId, complete: false, nextCursor: encodeReadCursor(scope, next, secret) };
}

export async function unreadErosAssistantCounts(
  db: ErosAssistantMessageStateDatabase,
  userId: string,
  sessions: Array<{ creatorId: string; sessionId: string }>,
): Promise<Map<string, number>> {
  if (!userId || !Array.isArray(sessions) || sessions.length > 100 ||
      new Set(sessions.map((item) => item.sessionId)).size !== sessions.length ||
      !sessions.every((item) => !!item.creatorId && UUID_PATTERN.test(item.sessionId))) {
    throw new ErosAdapterError('eros_unread_request_invalid', 400);
  }
  if (!sessions.length) return new Map();
  const counts = new Map<string, number>();
  for (const item of sessions) counts.set(item.sessionId, 0);
  const rows = await db.erosAssistantMessageState.groupBy({
    by: ['creatorId', 'sessionId'],
    where: { userId, readAt: null, OR: sessions.map(({ creatorId, sessionId }) => ({ creatorId, sessionId })) },
    _count: { _all: true },
  });
  for (const row of rows) {
    if (!sessions.some((item) => item.creatorId === row.creatorId && item.sessionId === row.sessionId) || !Number.isSafeInteger(row._count._all) || row._count._all < 0) {
      throw new ErosAdapterError('eros_response_invalid');
    }
    counts.set(row.sessionId, row._count._all);
  }
  return counts;
}

export async function erosAssistantReadAtById(
  db: ErosAssistantMessageStateDatabase,
  userId: string,
  creatorId: string,
  sessionId: string,
  messageIds: string[],
): Promise<Map<string, string | null>> {
  assertMessageStateIdentity(userId, creatorId, sessionId);
  if (!messageIds.length || messageIds.length > 100 || !messageIds.every((id) => MESSAGE_ID_PATTERN.test(id))) return new Map();
  const rows = await db.erosAssistantMessageState.findMany({
    where: { userId, creatorId, sessionId, messageId: { in: messageIds } },
    select: { messageId: true, readAt: true },
  });
  return new Map(rows.map((row) => [row.messageId, row.readAt instanceof Date ? row.readAt.toISOString() : null]));
}

export function erosInboxLastMessageSummary(message: { role: string; content: string }): {
  lastMessagePreview: string;
  lastMessageRole: 'user' | 'assistant' | 'system';
} {
  if (message.role === 'system_error') return {
    lastMessagePreview: 'Сообщение не удалось обработать. Попробуйте ещё раз.',
    lastMessageRole: 'system',
  };
  return {
    lastMessagePreview: message.content.slice(0, 240),
    lastMessageRole: message.role === 'user' ? 'user' : 'assistant',
  };
}

const EROS_HISTORY_PAGE_SIZE = 50;
const EROS_CURSOR_PREFIX = 'eros-before:';

export function encodeErosCursor(messageId: string): string {
  if (!MESSAGE_ID_PATTERN.test(messageId)) throw new ErosAdapterError('eros_request_invalid', 400);
  return `${EROS_CURSOR_PREFIX}${messageId}`;
}

export function decodeErosCursor(cursor: string | undefined): string | undefined {
  if (!cursor) return undefined;
  const match = /^eros-before:([A-Za-z0-9_-]{1,64})$/.exec(cursor);
  if (!match || !MESSAGE_ID_PATTERN.test(match[1])) throw new ErosAdapterError('eros_cursor_invalid', 400);
  return match[1];
}

function parseSafeCode(value: unknown): string {
  if (typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value)) return `eros_${value.toLowerCase()}`;
  return 'eros_request_failed';
}

export class ErosEngineClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly secret: Uint8Array;
  private readonly workerSecret?: Uint8Array;
  private readonly workerTenantId?: string;
  private readonly genomeWriteSecret?: string;
  private readonly worldEnrollment?: ErosWorldEnrollment;

  constructor(options: ErosClientOptions) {
    const url = new URL(options.baseUrl);
    const localHosts = new Set(['localhost', '127.0.0.1', '::1', 'host.docker.internal', 'eros', 'gpoint-eros']);
    if (url.protocol !== 'http:' || !localHosts.has(url.hostname.toLowerCase()) || url.username || url.password || url.search || url.hash) {
      throw new Error('eros_service_url_invalid');
    }
    this.baseUrl = url.toString().replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.worldEnrollment = options.worldEnrollment;
    this.timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 15_000, MAX_EROS_REQUEST_TIMEOUT_MS));
    this.secret = new TextEncoder().encode(options.jwtSecret);
    if (this.secret.byteLength < 32) throw new Error('eros_jwt_secret_too_short');
    if (options.genomeWriteSecret !== undefined) {
      this.genomeWriteSecret = options.genomeWriteSecret;
      if (new TextEncoder().encode(this.genomeWriteSecret).byteLength < 32) throw new Error('eros_genome_write_secret_too_short');
    }
    if (options.workerSigningSecret !== undefined) {
      this.workerSecret = new TextEncoder().encode(options.workerSigningSecret);
      if (this.workerSecret.byteLength < 32) throw new Error('eros_worker_signing_secret_too_short');
    }
    if (options.workerTenantId !== undefined) {
      if (!UUID_PATTERN.test(options.workerTenantId)) throw new Error('eros_worker_tenant_invalid');
      this.workerTenantId = options.workerTenantId;
    }
  }

  private async bearer(userId: string): Promise<string> {
    return new SignJWT({ aud: 'eros-engine', iss: 'gpoint-eros-adapter' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(this.secret);
  }

  private async request(path: string, userId: string, body: unknown, accept = 'application/json'): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await this.bearer(userId)}`,
          'content-type': 'application/json',
          accept,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ErosAdapterError('eros_timeout', 504);
      }
      throw new ErosAdapterError('eros_transport_error', 503);
    }
    if (!response.ok) {
      let code: unknown;
      try { code = (await response.json() as { code?: unknown }).code; } catch { /* hide upstream bodies */ }
      throw new ErosAdapterError(parseSafeCode(code), response.status >= 400 && response.status < 600 ? response.status : 503);
    }
    return response;
  }

  private async writeGenome(method: 'POST' | 'PUT', genomeId: string, card: ErosGenomeCard): Promise<string> {
    if (!UUID_PATTERN.test(genomeId)) throw new ErosAdapterError('eros_identity_invalid', 400);
    if (!this.genomeWriteSecret) throw new ErosAdapterError('eros_genome_write_not_configured', 503);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/svc/v1/genomes${method === 'PUT' ? `/${encodeURIComponent(genomeId)}` : ''}`, {
        method,
        headers: { 'content-type': 'application/json', accept: 'application/json', 'x-genome-write-secret': this.genomeWriteSecret },
        body: JSON.stringify(method === 'POST' ? { id: genomeId, card } : { card }),
        redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new ErosAdapterError('eros_timeout', 504);
      throw new ErosAdapterError('eros_transport_error', 503);
    }
    if (method === 'PUT') {
      // Stock Eros overwrites the existing genome in place and confirms with
      // 204 No Content; the stable id in the path is the confirmation.
      if (response.status !== 204) throw new ErosAdapterError('eros_genome_write_failed', response.status >= 400 && response.status < 600 ? response.status : 503);
      return genomeId;
    }
    if (response.status !== 200 && response.status !== 201) {
      throw new ErosAdapterError('eros_genome_write_failed', response.status >= 400 && response.status < 600 ? response.status : 503);
    }
    let result: { id?: unknown };
    try { result = await response.json() as { id?: unknown }; } catch { throw new ErosAdapterError('eros_genome_response_invalid'); }
    if (result.id !== genomeId) throw new ErosAdapterError('eros_genome_response_invalid');
    return genomeId;
  }

  createGenome(genomeId: string, card: ErosGenomeCard): Promise<string> {
    return this.writeGenome('POST', genomeId, card);
  }

  updateGenome(genomeId: string, card: ErosGenomeCard): Promise<string> {
    return this.writeGenome('PUT', genomeId, card);
  }

  async startSession(userId: string, genomeId: string | null | undefined, instanceId?: string, options: { forceNew?: boolean } = {}): Promise<{ sessionId: string; instanceId: string }> {
    if (!UUID_PATTERN.test(userId)) throw new ErosAdapterError('eros_identity_invalid', 400);
    if (instanceId && !UUID_PATTERN.test(instanceId)) throw new ErosAdapterError('eros_identity_invalid', 400);
    if (!instanceId && (typeof genomeId !== 'string' || !UUID_PATTERN.test(genomeId))) throw new ErosAdapterError('eros_identity_invalid', 400);
    if (options.forceNew && !instanceId) throw new ErosAdapterError('eros_force_new_requires_instance', 400);
    const body = instanceId ? { instance_id: instanceId } : { genome_id: genomeId };
    const response = await this.request('/comp/chat/start', userId, options.forceNew ? { ...body, force_new: true } : body);
    let value: ErosStartResponse;
    try { value = await response.json() as ErosStartResponse; } catch { throw new ErosAdapterError('eros_response_invalid'); }
    if (typeof value.session_id !== 'string' || !UUID_PATTERN.test(value.session_id) ||
        typeof value.instance_id !== 'string' || !UUID_PATTERN.test(value.instance_id)) {
      throw new ErosAdapterError('eros_response_invalid');
    }
    return { sessionId: value.session_id, instanceId: value.instance_id };
  }

  /** Group sessions are excluded from the ordinary session list. */
  async hasInstanceGroupMembership(userId: string, instanceId: string): Promise<boolean> {
    if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(instanceId)) throw new ErosAdapterError('eros_identity_invalid', 400);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/v2/comp/groups`, {
        method: 'GET', headers: { authorization: `Bearer ${await this.bearer(userId)}`, accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch { throw new ErosAdapterError('eros_groups_unavailable', 503); }
    if (!response.ok) throw new ErosAdapterError('eros_groups_unavailable', 503);
    let data: { groups?: unknown };
    try { data = await response.json() as { groups?: unknown }; } catch { throw new ErosAdapterError('eros_response_invalid'); }
    if (!Array.isArray(data.groups) || data.groups.length > 500) throw new ErosAdapterError('eros_response_invalid');
    let found = false;
    for (const group of data.groups) {
      if (!group || !Array.isArray(group.members) || group.members.length > 500) throw new ErosAdapterError('eros_response_invalid');
      for (const member of group.members) {
        if (!member || typeof member.instance_id !== 'string' || !UUID_PATTERN.test(member.instance_id)) throw new ErosAdapterError('eros_response_invalid');
        if (member.instance_id === instanceId) found = true;
      }
    }
    return found;
  }

  /** Stock Eros soft-archives one instance's sessions; it does not erase transcripts. */
  async archiveSessions(userId: string, instanceId: string): Promise<void> {
    if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(instanceId)) throw new ErosAdapterError('eros_identity_invalid', 400);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/comp/instance/${encodeURIComponent(instanceId)}/sessions`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${await this.bearer(userId)}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new ErosAdapterError('eros_timeout', 504);
      throw new ErosAdapterError('eros_transport_error', 503);
    }
    if (!response.ok) {
      let code: unknown;
      try { code = (await response.json() as { code?: unknown }).code; } catch { /* hide upstream bodies */ }
      throw new ErosAdapterError(parseSafeCode(code), response.status >= 400 && response.status < 600 ? response.status : 503);
    }
  }

  async sessions(userId: string): Promise<ErosSession[]> {
    if (!UUID_PATTERN.test(userId)) throw new ErosAdapterError('eros_identity_invalid', 400);
    const response = await this.fetchImpl(`${this.baseUrl}/comp/chat/${encodeURIComponent(userId)}/sessions`, {
      method: 'GET',
      headers: { authorization: `Bearer ${await this.bearer(userId)}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch((error: unknown) => {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new ErosAdapterError('eros_timeout', 504);
      throw new ErosAdapterError('eros_transport_error', 503);
    });
    if (!response.ok) throw new ErosAdapterError('eros_sessions_unavailable', response.status >= 400 && response.status < 600 ? response.status : 503);
    let data: { sessions?: unknown };
    try { data = await response.json() as { sessions?: unknown }; } catch { throw new ErosAdapterError('eros_response_invalid'); }
    if (!Array.isArray(data.sessions) || data.sessions.length > 500) throw new ErosAdapterError('eros_response_invalid');
    return data.sessions.map((item) => {
      if (!item || typeof item !== 'object') throw new ErosAdapterError('eros_response_invalid');
      const session = item as Record<string, unknown>;
      if (typeof session.session_id !== 'string' || !UUID_PATTERN.test(session.session_id) ||
          !(session.instance_id === null || (typeof session.instance_id === 'string' && UUID_PATTERN.test(session.instance_id))) ||
          !['text', 'voice', 'group'].includes(String(session.channel)) ||
          (session.channel !== 'group' && session.instance_id === null) ||
          typeof session.last_active_at !== 'string' || !Number.isFinite(Date.parse(session.last_active_at))) {
        throw new ErosAdapterError('eros_response_invalid');
      }
      return { sessionId: session.session_id, instanceId: session.instance_id as string | null, lastActiveAt: session.last_active_at, channel: session.channel as ErosSession['channel'] };
    });
  }

  async sendMessage(
    userId: string,
    sessionId: string,
    clientMessageId: string,
    content: string,
    identity?: { creatorId: string; instanceId: string },
    options: { memoryScope?: ErosMemoryScope; worldEnrollment?: boolean; contentTrait?: { tag: string; text: string }; giftTrait?: { tag: string; text: string } } = {},
  ): Promise<{ id: string; text: string; contentTraitInjected?: boolean; giftTraitInjected?: boolean }> {
    if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(sessionId) || !UUID_PATTERN.test(clientMessageId) || !content.trim() || content.length > 4_000) {
      throw new ErosAdapterError('eros_request_invalid', 400);
    }
    if (!identity || !UUID_PATTERN.test(identity.creatorId) || !UUID_PATTERN.test(identity.instanceId) ||
        !this.workerSecret || !this.workerTenantId) {
      throw new ErosAdapterError('eros_worker_identity_unavailable');
    }
    if (options.memoryScope !== undefined && !isErosMemoryScope(options.memoryScope)) throw new ErosAdapterError('eros_memory_scope_invalid', 400);
    if (options.contentTrait && (options.contentTrait.tag !== 'gpoint_content_context' ||
      options.contentTrait.text.length < 1 || options.contentTrait.text.length > 2000 ||
      /[\x00-\x1f\x7f]/.test(options.contentTrait.text))) throw new ErosAdapterError('eros_request_invalid', 400);
    if (options.giftTrait && (options.giftTrait.tag !== 'gpoint_gift_context' ||
      options.giftTrait.text.length < 1 || options.giftTrait.text.length > 2000 ||
      /[\x00-\x1f\x7f]/.test(options.giftTrait.text))) throw new ErosAdapterError('eros_request_invalid', 400);
    const bridgeIdentity = signBridgeIdentity({
      tenantId: this.workerTenantId,
      userId,
      creatorId: identity.creatorId,
      sessionId,
      instanceId: identity.instanceId,
      requestId: clientMessageId,
    }, this.workerSecret);
    // Only validated send operations enroll worlds, never history/start/read calls.
    if (options.worldEnrollment === true && !this.worldEnrollment) throw new ErosAdapterError('eros_world_enrollment_not_configured');
    if (options.worldEnrollment !== false && this.worldEnrollment) {
      try {
        await this.worldEnrollment(userId, sessionId, identity.instanceId);
      } catch {
        // Do not expose connection strings, SQL or private world data.
        throw new ErosAdapterError('eros_world_enrollment_failed');
      }
    }
    const response = await this.request(`/comp/chat/${encodeURIComponent(sessionId)}/message/stream`, userId,
      {
        content,
        client_msg_id: clientMessageId,
        ...(options.memoryScope === undefined ? {} : { memory_scope: options.memoryScope }),
        prompt_traits: [...GPOINT_EROS_RESPONSE_PROMPT_TRAITS, ...(options.contentTrait ? [options.contentTrait] : []), ...(options.giftTrait ? [options.giftTrait] : [])],
        audit: { user: bridgeIdentity },
      }, 'text/event-stream');
    if (!response.body) throw new ErosAdapterError('eros_response_invalid');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let totalBytes = 0;
    let messageId = '';
    let actionType = '';
    let text = '';
    let sawDone = false;
    let sawFinal = false;
    let contentTraitInjected = false;
    let giftTraitInjected = false;
    let truncatedAttempt = false;
    let ghostDone = false;
    let done = false;
    const acceptFrame = (frame: string) => {
      const payload = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      if (!payload) return;
      let event: Record<string, unknown>;
      try { event = JSON.parse(payload) as Record<string, unknown>; } catch { throw new ErosAdapterError('eros_response_invalid'); }
      if (event.type === 'meta') {
        if (sawDone && truncatedAttempt) text = '';
        sawDone = false;
        sawFinal = false;
        truncatedAttempt = false;
        ghostDone = false;
        if (typeof event.message_id === 'string') messageId = event.message_id;
        if (typeof event.action_type === 'string') actionType = event.action_type;
      } else if (event.type === 'delta' && typeof event.content === 'string') {
        text += event.content;
        if (text.length > MAX_REPLY_CHARS) throw new ErosAdapterError('eros_reply_too_large');
      } else if (event.type === 'error') {
        throw new ErosAdapterError(parseSafeCode(event.code));
      } else if (event.type === 'done') {
        sawDone = true;
        truncatedAttempt = event.truncated === true;
        ghostDone = actionType === 'ghost' && event.truncated === false && (event.ghost_fallback === undefined || event.ghost_fallback === false);
        if (event.ghost_fallback === true) throw new ErosAdapterError('eros_fallback_response');
      } else if (event.type === 'final') {
        contentTraitInjected = Array.isArray(event.prompt_injected) && event.prompt_injected.includes('gpoint_content_context');
        giftTraitInjected = Array.isArray(event.prompt_injected) && event.prompt_injected.includes('gpoint_gift_context');
        if (options.giftTrait && !giftTraitInjected) console.warn('EROS_GIFT_TRAIT_NOT_INJECTED');
        if (options.contentTrait && (!Array.isArray(event.prompt_injected) || !event.prompt_injected.includes('gpoint_content_context'))) console.warn('EROS_CONTENT_TRAIT_NOT_INJECTED');
        if (!sawDone) throw new ErosAdapterError('eros_response_invalid');
        sawFinal = true;
      }
    };
    try {
      while (!done) {
        const chunk = await reader.read();
        done = chunk.done;
        if (chunk.value) {
          totalBytes += chunk.value.byteLength;
          if (totalBytes > MAX_STREAM_BYTES) throw new ErosAdapterError('eros_response_too_large');
          buffer += decoder.decode(chunk.value, { stream: !done });
        }
        const frames = buffer.replaceAll('\r\n', '\n').split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) acceptFrame(frame);
      }
      if (buffer.trim()) acceptFrame(buffer);
    } catch (error) {
      if (!done) await reader.cancel().catch(() => undefined);
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ErosAdapterError('eros_timeout', 504);
      }
      throw error;
    } finally {
      reader.releaseLock();
    }
    if (sawDone && sawFinal && ghostDone && !truncatedAttempt && !text.trim() && MESSAGE_ID_PATTERN.test(messageId)) throw new ErosGhostedError();
    if (!sawDone || !sawFinal || truncatedAttempt || !MESSAGE_ID_PATTERN.test(messageId) || actionType !== 'reply' || !text.trim()) {
      throw new ErosAdapterError('eros_response_invalid');
    }
    const canonicalId = erosMessageUuid(messageId);
    if (!canonicalId) throw new ErosAdapterError('eros_response_invalid');
    return { id: canonicalId, text, ...(options.contentTrait ? { contentTraitInjected } : {}), ...(options.giftTrait ? { giftTraitInjected } : {}) };
  }

  async history(userId: string, sessionId: string, limit = 50, before?: string, around?: string): Promise<ErosHistoryPage> {
    if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(sessionId) || !Number.isInteger(limit) || limit < 1 || limit > 100 || (before !== undefined && !MESSAGE_ID_PATTERN.test(before)) || (around !== undefined && (!MESSAGE_ID_PATTERN.test(around) || before !== undefined))) {
      throw new ErosAdapterError('eros_request_invalid', 400);
    }
    const pageSize = Math.min(limit, EROS_HISTORY_PAGE_SIZE);
    const params = new URLSearchParams({ limit: String(pageSize) });
    if (before) params.set('before', before);
    if (around) params.set('around', around);
    const response = await this.fetchImpl(`${this.baseUrl}/bff/v1/comp/chat/${encodeURIComponent(sessionId)}/history?${params}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${await this.bearer(userId)}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    }).catch((error: unknown) => {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new ErosAdapterError('eros_timeout', 504);
      throw new ErosAdapterError('eros_transport_error', 503);
    });
    if (!response.ok) {
      let code: unknown;
      try { code = (await response.json() as { code?: unknown }).code; } catch { /* hide upstream bodies */ }
      throw new ErosAdapterError(parseSafeCode(code), response.status >= 400 && response.status < 600 ? response.status : 503);
    }
    let data: { messages?: unknown; total?: unknown };
    try { data = await response.json() as { messages?: unknown; total?: unknown }; } catch { throw new ErosAdapterError('eros_response_invalid'); }
    if (!Array.isArray(data.messages) || data.messages.length > pageSize || data.total !== data.messages.length) {
      throw new ErosAdapterError('eros_response_invalid');
    }
    const messages = data.messages.map((item) => {
      if (!item || typeof item !== 'object') throw new ErosAdapterError('eros_response_invalid');
      const message = item as Record<string, unknown>;
      if (typeof message.id !== 'string' || !MESSAGE_ID_PATTERN.test(message.id) ||
          !['user', 'assistant', 'system_error'].includes(String(message.role)) ||
          typeof message.content !== 'string' || typeof message.sent_at !== 'string' || !Number.isFinite(Date.parse(message.sent_at))) {
        throw new ErosAdapterError('eros_response_invalid');
      }
      const rawTurn = message.turn && typeof message.turn === 'object' ? message.turn as Record<string, unknown> : null;
      const turn = message.role === 'user' && rawTurn &&
        ['pending', 'answered', 'ghosted', 'failed'].includes(String(rawTurn.status)) &&
        (rawTurn.merged_into === undefined || rawTurn.merged_into === null ||
          (typeof rawTurn.merged_into === 'string' && UUID_PATTERN.test(rawTurn.merged_into)))
        ? { status: rawTurn.status as NonNullable<ErosHistoryMessage['turn']>['status'],
            ...(typeof rawTurn.merged_into === 'string' ? { mergedInto: rawTurn.merged_into } : {}) } : undefined;
      const reaction = message.role === 'user' || message.role === 'assistant' ? parseErosHistoryReaction(message.reaction) : undefined;
      return {
        id: message.id,
        role: message.role as string,
        content: message.content,
        sent_at: message.sent_at,
        ...(typeof message.read_at === 'string' ? { read_at: message.read_at } : {}),
        ...(reaction ? { reaction } : {}),
        ...(turn ? { turn } : {}),
        ...(typeof message.client_msg_id === 'string' && UUID_PATTERN.test(message.client_msg_id) ? { client_msg_id: message.client_msg_id } : {}),
      };
    });
    return { messages, total: data.total as number };
  }
}

export function createErosEngineClient(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): ErosEngineClient | null {
  if (env.EROS_ENABLED !== 'true') return null;
  if (!env.EROS_SERVICE_URL || !env.EROS_JWT_SECRET) throw new ErosAdapterError('eros_configuration_incomplete');
  let timeoutMs: number | undefined;
  if (env.EROS_REQUEST_TIMEOUT_MS !== undefined) {
    if (!/^[0-9]{1,6}$/.test(env.EROS_REQUEST_TIMEOUT_MS)) throw new ErosAdapterError('eros_timeout_invalid', 500);
    timeoutMs = Number(env.EROS_REQUEST_TIMEOUT_MS);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > MAX_EROS_REQUEST_TIMEOUT_MS) {
      throw new ErosAdapterError('eros_timeout_invalid', 500);
    }
  }
  return new ErosEngineClient({
    baseUrl: env.EROS_SERVICE_URL,
    jwtSecret: env.EROS_JWT_SECRET,
    workerSigningSecret: env.EROS_WORKER_SIGNING_SECRET,
    workerTenantId: env.EROS_WORKER_TENANT_ID,
    genomeWriteSecret: env.EROS_GENOME_WRITE_SECRET,
    worldEnrollment: createErosWorldEnrollment(env),
    timeoutMs,
    fetchImpl,
  });
}
