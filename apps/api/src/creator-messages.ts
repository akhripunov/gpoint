import { appAgeState } from './app-age-store.js';
import { BadRequestException, Controller, Get, Headers, HttpException, NotFoundException, Param, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { loadGpointAgeAssurance } from './gpoint-chat-store.js';
import { erosIdentityFor, createErosEngineClient, type ErosEngineClient, type ErosSession } from './eros-adapter.js';
import { resolveSession } from './session.js';
import { creatorPolicyUrls } from './creator-policy-notice.js';
import { ensurePublicIdentity } from './user-identity.js';

const prisma = new PrismaClient();
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CREATOR_MESSAGES_TEST_ACCOUNT_COUNT = 3;
const CREATOR_MESSAGES_TEST_USER_ID = /^c[a-z0-9]{24}$/;
const validCreatorMessagesTestId = (id: string) => CREATOR_MESSAGES_TEST_USER_ID.test(id) || UUID.test(id);

/** Temporary closed-test access. Malformed or incomplete allowlists fail closed. */
function creatorMessagesTestUserIds(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.GPOINT_CREATOR_MESSAGES_TEST_MODE !== 'true') return [];
  const configured = env.GPOINT_CREATOR_MESSAGES_TEST_USER_IDS;
  if (!configured) return [];
  const ids = configured.split(',').map((id) => id.trim());
  if (ids.length !== CREATOR_MESSAGES_TEST_ACCOUNT_COUNT || ids.some((id) => !validCreatorMessagesTestId(id))) return [];
  if (new Set(ids).size !== CREATOR_MESSAGES_TEST_ACCOUNT_COUNT) return [];
  return ids;
}

export function creatorMessagesTestAccount(userId: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return validCreatorMessagesTestId(userId) && creatorMessagesTestUserIds(env).includes(userId);
}

export type CreatorMessagesPolicy = { tenantId: string; version: string };
export function creatorMessagesPolicy(env: NodeJS.ProcessEnv = process.env): CreatorMessagesPolicy | null {
  const tenantId = env.GPOINT_CHAT_POLICY_TENANT_ID ?? '';
  const version = env.GPOINT_CREATOR_MESSAGES_POLICY_VERSION ?? '';
  if (env.GPOINT_CREATOR_MESSAGES_ENABLED !== 'true' || !UUID.test(tenantId) || !/^[A-Za-z0-9._-]{1,64}$/.test(version)) return null;
  return { tenantId, version };
}

// One versioned GPoint onboarding acceptance; independent of Creator Messages activation.
type PublishedGpointPolicy = { tenantId: string; profileId: string; disclosureVersion: number; termsVersion: string; privacyVersion: string; termsUrl: string; privacyUrl: string };
type PublishedCreatorPolicy = CreatorMessagesPolicy & PublishedGpointPolicy;
type PolicyDb = Pick<Prisma.TransactionClient, 'gpointChatPolicyProfile' | 'gpointChatConsent' | 'gpointAiDisclosureReceipt'>;
const NOTICE_CHANNEL = 'gpoint_creator_policy_notice';

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

async function publishedGpointPolicy(db: PolicyDb, now = new Date()): Promise<PublishedGpointPolicy | null> {
  const tenantId = process.env.GPOINT_CHAT_POLICY_TENANT_ID ?? '';
  if (!UUID.test(tenantId)) return null;
  const urls = creatorPolicyUrls();
  if (!urls) return null;
  const profiles = await db.gpointChatPolicyProfile.findMany({ where: {
    sourceTenantId: tenantId, status: 'active', effectiveFrom: { lte: now },
    OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
  }, orderBy: [{ version: 'desc' }, { effectiveFrom: 'desc' }, { id: 'asc' }] });
  const profile = profiles[0];
  if (!profile || !profile.termsVersion || !profile.privacyVersion ||
      (profile.rules as Record<string, unknown>)?.minimum_age !== 18 ||
      !(profile.rules as Record<string, unknown>)?.ai_disclosure_required) return null;
  if (profiles.filter((row) => row.version === profile.version).some((row) =>
    row.termsVersion !== profile.termsVersion || row.privacyVersion !== profile.privacyVersion || stableJson(row.rules) !== stableJson(profile.rules))) return null;
  return { tenantId, profileId: profile.id, disclosureVersion: profile.version,
    termsVersion: profile.termsVersion, privacyVersion: profile.privacyVersion, ...urls };
}

async function hasAcceptedGpointPolicy(db: PolicyDb, policy: PublishedGpointPolicy, userId: string) {
  const [consents, receipts] = await Promise.all([
    db.gpointChatConsent.findMany({ where: {
      sourceTenantId: policy.tenantId, userId, revokedAt: null,
      purpose: { in: ['terms_of_use', 'privacy_policy'] },
    } }),
    db.gpointAiDisclosureReceipt.findMany({ where: {
      sourceTenantId: policy.tenantId, userId, policyProfileId: policy.profileId,
      policyVersion: policy.disclosureVersion, channel: NOTICE_CHANNEL,
    } }),
  ]);
  const terms = consents.filter(row => row.purpose === 'terms_of_use');
  const privacy = consents.filter(row => row.purpose === 'privacy_policy');
  const termsAccepted = terms.length === 1 && terms[0].policyVersion === policy.termsVersion;
  const privacyAccepted = privacy.length === 1 && privacy[0].policyVersion === policy.privacyVersion;
  const disclosureAccepted = receipts.length > 0;
  return { termsAccepted, privacyAccepted, disclosureAccepted,
    accepted: termsAccepted && privacyAccepted && disclosureAccepted };
}

async function publishedCreatorPolicy(db: PolicyDb, now = new Date()): Promise<PublishedCreatorPolicy | null> {
  const gate = creatorMessagesPolicy();
  const policy = await publishedGpointPolicy(db, now);
  if (!gate || !policy || gate.tenantId !== policy.tenantId || gate.version !== policy.privacyVersion) return null;
  return { ...policy, ...gate };
}

export async function creatorServiceNotice(userId: string, db = prisma) {
  const policy = await publishedGpointPolicy(db);
  if (!policy) throw new HttpException({ code: 'GPOINT_TERMS_PRIVACY_UNAVAILABLE' }, 503);
  const acceptance = await hasAcceptedGpointPolicy(db, policy, userId);
  return { ...acceptance, termsVersion: policy.termsVersion, privacyVersion: policy.privacyVersion,
    disclosureVersion: policy.disclosureVersion,
    termsUrl: policy.termsUrl, privacyUrl: policy.privacyUrl };
}

export async function acceptCreatorServiceNotice(userId: string, body: { termsAccepted?: unknown; privacyAccepted?: unknown; termsVersion?: unknown; privacyVersion?: unknown; disclosureVersion?: unknown }, db = prisma) {
  if (body?.termsAccepted !== true || body?.privacyAccepted !== true) throw new BadRequestException({ code: 'explicit_policy_acceptance_required' });
  const age = await appAgeState(db, userId);
  if (!age.eligible) throw new HttpException({ code: 'AGE_ASSURANCE_REQUIRED' }, 403);
  await db.$transaction(async tx => {
    const policy = await publishedGpointPolicy(tx);
    if (!policy || body.termsVersion !== policy.termsVersion || body.privacyVersion !== policy.privacyVersion ||
        body.disclosureVersion !== policy.disclosureVersion) throw new HttpException({ code: 'CHAT_DISCLOSURE_UPDATE_REQUIRED' }, 409);
    const acceptance = await hasAcceptedGpointPolicy(tx, policy, userId);
    if (acceptance.accepted) return;
    const now = new Date();
    const changedPurposes: Array<{ purpose: 'terms_of_use' | 'privacy_policy'; policyVersion: string }> = [];
    if (!acceptance.termsAccepted) changedPurposes.push({ purpose: 'terms_of_use', policyVersion: policy.termsVersion });
    if (!acceptance.privacyAccepted) changedPurposes.push({ purpose: 'privacy_policy', policyVersion: policy.privacyVersion });
    for (const { purpose } of changedPurposes) {
      await tx.gpointChatConsent.updateMany({ where: { userId, sourceTenantId: policy.tenantId, purpose, revokedAt: null }, data: { revokedAt: now } });
    }
    if (changedPurposes.length) await tx.gpointChatConsent.createMany({ data: changedPurposes.map(({ purpose, policyVersion }) => ({
      id: randomUUID(), userId, sourceTenantId: policy.tenantId, purpose, policyVersion, grantedAt: now,
    })) });
    if (!acceptance.disclosureAccepted) await tx.gpointAiDisclosureReceipt.create({ data: {
      id: randomUUID(), userId, sourceTenantId: policy.tenantId, policyProfileId: policy.profileId,
      policyVersion: policy.disclosureVersion, channel: NOTICE_CHANNEL, receiptKey: randomUUID(),
      displayedAt: now, memoryOptIn: false, memoryOptInAt: null,
    } });
  }, { isolationLevel: 'Serializable' });
  return creatorServiceNotice(userId, db);
}

type MappingCursor = { updatedAt: string; userId: string };
export function encodeCreatorMessagesCursor(value: MappingCursor): string {
  if (!Number.isFinite(Date.parse(value.updatedAt)) || !/^[A-Za-z0-9_-]{1,64}$/.test(value.userId)) throw new BadRequestException({ code: 'invalid_cursor' });
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
export function decodeCreatorMessagesCursor(value?: string): MappingCursor | null {
  if (!value) return null;
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new BadRequestException({ code: 'invalid_cursor' });
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as MappingCursor;
    if (!parsed || !Number.isFinite(Date.parse(parsed.updatedAt)) || !/^[A-Za-z0-9_-]{1,64}$/.test(parsed.userId)) throw new Error();
    return parsed;
  } catch { throw new BadRequestException({ code: 'invalid_cursor' }); }
}

function safeErosError(error: unknown): never {
  const status = error && typeof error === 'object' && 'status' in error && Number.isInteger((error as any).status)
    ? Math.max(400, Math.min(599, (error as any).status)) : 503;
  throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, status);
}

export function creatorTextSessions(sessions: ErosSession[], instanceId: string): ErosSession[] {
  return sessions.filter((session) => session.channel === 'text' && session.instanceId === instanceId)
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
}

export async function buildCreatorSessionSummaries(
  eros: Pick<ErosEngineClient, 'sessions'>,
  subscriberId: string,
  creatorId: string,
  instanceId: string,
) {
  const identity = erosIdentityFor({ userId: subscriberId, creatorId });
  return creatorTextSessions(await eros.sessions(identity.userId), instanceId)
    .map((session) => ({ id: session.sessionId, lastActiveAt: session.lastActiveAt }));
}

export async function buildCreatorInboxItems(
  rows: Array<{ userId: string; instanceId: string; user: { publicDisplayName: string | null } }>,
  creatorId: string,
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
) {
  const result: Array<Awaited<ReturnType<typeof buildOneCreatorInboxItem>>> = [];
  for (let offset = 0; offset < rows.length; offset += 4) {
    result.push(...await Promise.all(rows.slice(offset, offset + 4).map((row) => buildOneCreatorInboxItem(row, creatorId, eros))));
  }
  return result;
}

async function buildOneCreatorInboxItem(
  row: { userId: string; instanceId: string; user: { publicDisplayName: string | null } },
  creatorId: string,
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
) {
  const identity = erosIdentityFor({ userId: row.userId, creatorId });
  const sessions = creatorTextSessions(await eros.sessions(identity.userId), row.instanceId);
  const session = sessions[0];
  if (!session) return null;
  // Stock EROS exposes one user's sessions/history at a time; fetch one latest message per page row.
  const preview = await eros.history(identity.userId, session.sessionId, 1);
  const message = preview.messages.at(-1);
  return {
    id: session.sessionId,
    subscriberId: row.userId,
    subscriberName: row.user.publicDisplayName ?? 'Subscriber',
    sessionCount: sessions.length,
    lastMessagePreview: message?.role === 'system_error' ? 'Message could not be processed.' : (message?.content ?? ''),
    lastMessageRole: message?.role === 'user' ? 'subscriber' as const : 'character' as const,
    lastMessageAt: message?.sent_at ?? session.lastActiveAt,
  };
}

export async function loadCreatorConversationPage(
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
  input: { subscriberId: string; creatorId: string; instanceId: string; sessionId: string; before?: string },
) {
  const identity = erosIdentityFor({ userId: input.subscriberId, creatorId: input.creatorId });
  const session = creatorTextSessions(await eros.sessions(identity.userId), input.instanceId).find((candidate) => candidate.sessionId === input.sessionId);
  if (!session) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
  const parsedBefore = input.before?.startsWith('eros-before:') ? input.before.slice('eros-before:'.length) : undefined;
  if (input.before && !/^[A-Za-z0-9_-]{1,64}$/.test(parsedBefore ?? '')) throw new BadRequestException({ code: 'invalid_cursor' });
  const page = await eros.history(identity.userId, input.sessionId, 50, parsedBefore);
  const items = page.messages.map((item) => ({ id: item.id, role: item.role === 'user' ? 'user' as const : 'assistant' as const, text: item.role === 'system_error' ? 'Message could not be processed. Please try again.' : item.content, occurredAt: item.sent_at }));
  return { items, nextCursor: page.messages.length === 50 ? `eros-before:${page.messages[0].id}` : null };
}

@Controller('creator')
export class CreatorMessagesController {
  private userId(headers: Record<string, string | undefined>): string {
    const id = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (!id) throw new UnauthorizedException();
    return id;
  }

  private async policy(userId: string): Promise<string[] | null> {
    if (creatorMessagesTestAccount(userId)) {
      const age = await loadGpointAgeAssurance(prisma, userId);
      if (!age.eligible) throw new HttpException({ code: 'AGE_ASSURANCE_REQUIRED' }, 403);
      return creatorMessagesTestUserIds();
    }
    const policy = await publishedCreatorPolicy(prisma);
    if (!policy) throw new HttpException({ code: 'CREATOR_MESSAGES_NOT_AVAILABLE' }, 404);
    const age = await loadGpointAgeAssurance(prisma, userId);
    if (!age.eligible) throw new HttpException({ code: 'AGE_ASSURANCE_REQUIRED' }, 403);
    if (!(await creatorServiceNotice(userId)).accepted) throw new HttpException({ code: 'CHAT_DISCLOSURE_UPDATE_REQUIRED' }, 403);
    return null;
  }

  private async ownedCreator(userId: string) {
    const owner = await prisma.creatorOwner.findFirst({ where: { userId }, select: { creatorId: true } });
    if (!owner) throw new NotFoundException({ code: 'CREATOR_NOT_FOUND' });
    const creator = await prisma.creator.findFirst({
      where: { id: owner.creatorId, owners: { some: { userId } }, profile: { status: 'APPROVED', isTestPersona: false } },
      select: { id: true, displayName: true },
    });
    if (!creator) throw new NotFoundException({ code: 'CREATOR_NOT_FOUND' });
    return creator;
  }

  @Get('me/messages')
  async list(
    @Headers() headers: Record<string, string | undefined>,
    @Query('cursor') cursorValue?: string,
    @Query('limit') limitValue?: string,
    @Query('q') queryValue?: string,
  ) {
    const ownerId = this.userId(headers);
    const testUserIds = await this.policy(ownerId);
    const creator = await this.ownedCreator(ownerId);
    const cursor = decodeCreatorMessagesCursor(cursorValue);
    const limit = limitValue === undefined ? DEFAULT_PAGE_SIZE : Number(limitValue);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw new BadRequestException({ code: 'invalid_limit' });
    const query = queryValue?.trim().slice(0, 80) ?? '';
    const where: any = { creatorId: creator.id };
    if (testUserIds) where.userId = { in: testUserIds };
    if (query) where.user = { is: { OR: [
          { publicDisplayName: { contains: query, mode: 'insensitive' } },
          { publicUsername: { contains: query.replace(/^@/, ''), mode: 'insensitive' } },
        ] } };
    if (cursor) where.OR = [
      { updatedAt: { lt: new Date(cursor.updatedAt) } },
      { updatedAt: new Date(cursor.updatedAt), userId: { lt: cursor.userId } },
    ];
    const rows = await prisma.erosRelationshipMapping.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { userId: 'desc' }],
      take: limit + 1,
      select: { userId: true, instanceId: true, updatedAt: true, user: { select: { publicDisplayName: true } } },
    });
    const pageRows = await Promise.all(rows.slice(0, limit).map(async (row) => {
      const identity = row.user.publicDisplayName
        ? { displayName: row.user.publicDisplayName }
        : await ensurePublicIdentity(prisma, row.userId);
      return { ...row, user: { publicDisplayName: identity.displayName } };
    }));
    const eros = createErosEngineClient();
    if (!eros && pageRows.length) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    let items: Awaited<ReturnType<typeof buildCreatorInboxItems>>;
    try { items = eros ? await buildCreatorInboxItems(pageRows, creator.id, eros) : []; }
    catch (error) { safeErosError(error); }
    await this.ownedCreator(ownerId);
    const nextCursor = rows.length > limit && pageRows.length
      ? encodeCreatorMessagesCursor({ updatedAt: pageRows.at(-1)!.updatedAt.toISOString(), userId: pageRows.at(-1)!.userId })
      : null;
    return { creator: { id: creator.id, displayName: creator.displayName }, items: items.filter(Boolean), nextCursor };
  }

  @Get('me/messages/:subscriberId/sessions')
  async sessions(@Headers() headers: Record<string, string | undefined>, @Param('subscriberId') subscriberId: string) {
    const ownerId = this.userId(headers);
    const testUserIds = await this.policy(ownerId);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(subscriberId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const creator = await this.ownedCreator(ownerId);
    if (testUserIds && !testUserIds.includes(subscriberId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const mapping = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId: subscriberId, creatorId: creator.id } },
      select: { userId: true, instanceId: true },
    });
    if (!mapping) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const eros = createErosEngineClient();
    if (!eros) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    try {
      const items = await buildCreatorSessionSummaries(eros, subscriberId, creator.id, mapping.instanceId);
      await this.ownedCreator(ownerId);
      return { items };
    }
    catch (error) { if (error instanceof HttpException) throw error; safeErosError(error); }
  }

  @Get('me/messages/:subscriberId/:sessionId')
  async history(
    @Headers() headers: Record<string, string | undefined>,
    @Param('subscriberId') subscriberId: string,
    @Param('sessionId') sessionId: string,
    @Query('before') before?: string,
  ) {
    const ownerId = this.userId(headers);
    const testUserIds = await this.policy(ownerId);
    if (!UUID.test(sessionId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const creator = await this.ownedCreator(ownerId);
    if (testUserIds && !testUserIds.includes(subscriberId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const mapping = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId: subscriberId, creatorId: creator.id } },
      select: { userId: true, instanceId: true },
    });
    if (!mapping) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const eros = createErosEngineClient();
    if (!eros) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    try {
      const page = await loadCreatorConversationPage(eros, { subscriberId, creatorId: creator.id, instanceId: mapping.instanceId, sessionId, before });
      await this.ownedCreator(ownerId);
      return page;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      safeErosError(error);
    }
  }

}
