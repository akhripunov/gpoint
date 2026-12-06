import { BadRequestException, Body, Controller, Get, Headers, HttpException, NotFoundException, Param, Post, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { erosIdentityFor, createErosEngineClient, type ErosEngineClient, type ErosSession } from './eros-adapter.js';
import { resolveSession } from './session.js';
import { loadGpointChatState } from './gpoint-chat-store.js';
import { isGpointMessageAgeEligible } from './gpoint-chat-state.js';

const prisma = new PrismaClient();
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CreatorMessagesPolicy = { tenantId: string; version: string };
export function creatorMessagesPolicy(env: NodeJS.ProcessEnv = process.env): CreatorMessagesPolicy | null {
  const tenantId = env.GPOINT_CHAT_POLICY_TENANT_ID ?? '';
  const version = env.GPOINT_CREATOR_MESSAGES_POLICY_VERSION ?? '';
  if (env.GPOINT_CREATOR_MESSAGES_ENABLED !== 'true' || !UUID.test(tenantId) || !/^[A-Za-z0-9._-]{1,64}$/.test(version)) return null;
  return { tenantId, version };
}

export function creatorVisibilityConsentIsActive(rows: Array<{ purpose: string; policyVersion: string; revokedAt: Date | null }>, expectedVersion: string): boolean {
  const active = rows.filter((row) => row.purpose === 'creator_chat_visibility' && row.policyVersion === expectedVersion && row.revokedAt === null);
  return active.length === 1;
}

export function assertCreatorVisibilityConsent(required: boolean, accepted: boolean): void {
  if (required && !accepted) throw new HttpException({ code: 'CREATOR_VISIBILITY_CONSENT_REQUIRED' }, 403);
}

export async function hasCreatorVisibilityConsent(userId: string): Promise<boolean> {
  const policy = creatorMessagesPolicy();
  if (!policy) return true;
  const rows = await prisma.gpointChatConsent.findMany({
    where: { sourceTenantId: policy.tenantId, userId, purpose: 'creator_chat_visibility', policyVersion: policy.version },
    select: { purpose: true, policyVersion: true, revokedAt: true },
  });
  return creatorVisibilityConsentIsActive(rows, policy.version);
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

function sessionFor(sessions: ErosSession[], instanceId: string): ErosSession | null {
  return sessions.filter((session) => session.channel === 'text' && session.instanceId === instanceId)
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt))[0] ?? null;
}

export async function buildCreatorInboxItems(
  rows: Array<{ userId: string; instanceId: string; user: { firstName: string | null; lastName: string | null; telegramUsername: string | null } }>,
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
  row: { userId: string; instanceId: string; user: { firstName: string | null; lastName: string | null; telegramUsername: string | null } },
  creatorId: string,
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
) {
  const identity = erosIdentityFor({ userId: row.userId, creatorId });
  const session = sessionFor(await eros.sessions(identity.userId), row.instanceId);
  if (!session) return null;
  // Stock EROS exposes one user's sessions/history at a time; fetch one latest message per page row.
  const preview = await eros.history(identity.userId, session.sessionId, 1);
  const message = preview.messages.at(-1);
  return {
    id: session.sessionId,
    subscriberId: row.userId,
    subscriberName: [row.user.firstName, row.user.lastName].filter(Boolean).join(' ').trim() || (row.user.telegramUsername ? `@${row.user.telegramUsername}` : 'Subscriber'),
    lastMessagePreview: message?.role === 'system_error' ? 'Message could not be processed.' : (message?.content ?? ''),
    lastMessageRole: message?.role === 'user' ? 'subscriber' as const : 'character' as const,
    lastMessageAt: session.lastActiveAt,
  };
}

export async function loadCreatorConversationPage(
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
  input: { subscriberId: string; creatorId: string; instanceId: string; sessionId: string; before?: string },
) {
  const identity = erosIdentityFor({ userId: input.subscriberId, creatorId: input.creatorId });
  const session = sessionFor(await eros.sessions(identity.userId), input.instanceId);
  if (!session || session.sessionId !== input.sessionId) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
  const parsedBefore = input.before?.startsWith('eros-before:') ? input.before.slice('eros-before:'.length) : undefined;
  if (input.before && !/^[A-Za-z0-9_-]{1,64}$/.test(parsedBefore ?? '')) throw new BadRequestException({ code: 'invalid_cursor' });
  const page = await eros.history(identity.userId, input.sessionId, 50, parsedBefore);
  return {
    items: page.messages.map((item) => ({ id: item.id, role: item.role === 'user' ? 'user' as const : 'assistant' as const, text: item.role === 'system_error' ? 'Message could not be processed. Please try again.' : item.content, occurredAt: item.sent_at })),
    nextCursor: page.messages.length === 50 ? `eros-before:${page.messages[0].id}` : null,
  };
}

@Controller('creator')
export class CreatorMessagesController {
  private userId(headers: Record<string, string | undefined>): string {
    const id = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (!id) throw new UnauthorizedException();
    return id;
  }

  private policy(): CreatorMessagesPolicy {
    const policy = creatorMessagesPolicy();
    if (!policy) throw new HttpException({ code: 'CREATOR_MESSAGES_NOT_AVAILABLE' }, 404);
    return policy;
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
    const policy = this.policy();
    const creator = await this.ownedCreator(ownerId);
    const cursor = decodeCreatorMessagesCursor(cursorValue);
    const limit = limitValue === undefined ? DEFAULT_PAGE_SIZE : Number(limitValue);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw new BadRequestException({ code: 'invalid_limit' });
    const query = queryValue?.trim().slice(0, 80) ?? '';
    const activeConsents = await prisma.gpointChatConsent.findMany({
      where: { sourceTenantId: policy.tenantId, purpose: 'creator_chat_visibility', policyVersion: policy.version, revokedAt: null },
      select: { userId: true, id: true },
    });
    const consentCount = new Map<string, number>();
    for (const consent of activeConsents) consentCount.set(consent.userId, (consentCount.get(consent.userId) ?? 0) + 1);
    const allowedUserIds = [...consentCount].filter(([, count]) => count === 1).map(([id]) => id);
    if (!allowedUserIds.length) return { creator: { id: creator.id, displayName: creator.displayName }, items: [], nextCursor: null };
    const where: any = { creatorId: creator.id, userId: { in: allowedUserIds } };
    if (query) where.user = { OR: [
      { firstName: { contains: query, mode: 'insensitive' } },
      { lastName: { contains: query, mode: 'insensitive' } },
      { telegramUsername: { contains: query, mode: 'insensitive' } },
    ] };
    if (cursor) where.OR = [
      { updatedAt: { lt: new Date(cursor.updatedAt) } },
      { updatedAt: new Date(cursor.updatedAt), userId: { lt: cursor.userId } },
    ];
    const rows = await prisma.erosRelationshipMapping.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { userId: 'desc' }],
      take: limit + 1,
      select: { userId: true, instanceId: true, updatedAt: true, user: { select: { firstName: true, lastName: true, telegramUsername: true } } },
    });
    const pageRows = rows.slice(0, limit);
    const eros = createErosEngineClient();
    if (!eros) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    let items: Awaited<ReturnType<typeof buildCreatorInboxItems>>;
    try { items = await buildCreatorInboxItems(pageRows, creator.id, eros); }
    catch (error) { safeErosError(error); }
    const nextCursor = rows.length > limit && pageRows.length
      ? encodeCreatorMessagesCursor({ updatedAt: pageRows.at(-1)!.updatedAt.toISOString(), userId: pageRows.at(-1)!.userId })
      : null;
    return { creator: { id: creator.id, displayName: creator.displayName }, items: items.filter(Boolean), nextCursor };
  }

  @Get('me/messages/:subscriberId/:sessionId')
  async history(
    @Headers() headers: Record<string, string | undefined>,
    @Param('subscriberId') subscriberId: string,
    @Param('sessionId') sessionId: string,
    @Query('before') before?: string,
  ) {
    const ownerId = this.userId(headers);
    const policy = this.policy();
    if (!UUID.test(sessionId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const creator = await this.ownedCreator(ownerId);
    const mapping = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId: subscriberId, creatorId: creator.id } },
      select: { userId: true, instanceId: true },
    });
    if (!mapping) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const consent = await prisma.gpointChatConsent.findMany({
      where: { sourceTenantId: policy.tenantId, userId: subscriberId, purpose: 'creator_chat_visibility', policyVersion: policy.version },
      select: { purpose: true, policyVersion: true, revokedAt: true },
    });
    if (!creatorVisibilityConsentIsActive(consent, policy.version)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const eros = createErosEngineClient();
    if (!eros) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    try {
      return await loadCreatorConversationPage(eros, { subscriberId, creatorId: creator.id, instanceId: mapping.instanceId, sessionId, before });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      safeErosError(error);
    }
  }

  @Get('me/messages/visibility-consent')
  async visibilityConsent(@Headers() headers: Record<string, string | undefined>) {
    const userId = this.userId(headers);
    const policy = this.policy();
    const rows = await prisma.gpointChatConsent.findMany({ where: { sourceTenantId: policy.tenantId, userId, purpose: 'creator_chat_visibility' }, select: { purpose: true, policyVersion: true, revokedAt: true } });
    return { enabled: true, version: policy.version, accepted: creatorVisibilityConsentIsActive(rows, policy.version) };
  }

  @Post('me/messages/visibility-consent')
  async acceptVisibilityConsent(@Headers() headers: Record<string, string | undefined>, @Body() body: { accepted?: unknown; version?: unknown }) {
    const userId = this.userId(headers);
    const policy = this.policy();
    if (body?.accepted !== true || body.version !== policy.version) throw new BadRequestException({ code: 'explicit_creator_visibility_consent_required' });
    const state = await loadGpointChatState(prisma, userId);
    if (!isGpointMessageAgeEligible(state)) throw new HttpException({ code: 'AGE_ASSURANCE_REQUIRED' }, 403);
    const current = await prisma.gpointChatConsent.findMany({ where: { sourceTenantId: policy.tenantId, userId, purpose: 'creator_chat_visibility', policyVersion: policy.version }, select: { purpose: true, policyVersion: true, revokedAt: true } });
    if (creatorVisibilityConsentIsActive(current, policy.version)) return { enabled: true, accepted: true, version: policy.version };
    if (current.filter((row) => row.revokedAt === null).length > 1) throw new HttpException({ code: 'CHAT_POLICY_UNAVAILABLE' }, 503);
    await prisma.gpointChatConsent.create({ data: { id: randomUUID(), sourceTenantId: policy.tenantId, userId, purpose: 'creator_chat_visibility', grantedAt: new Date(), policyVersion: policy.version } });
    return { enabled: true, accepted: true, version: policy.version };
  }

  @Post('me/messages/visibility-consent/revoke')
  async revokeVisibilityConsent(@Headers() headers: Record<string, string | undefined>) {
    const userId = this.userId(headers);
    const policy = this.policy();
    await prisma.gpointChatConsent.updateMany({ where: { sourceTenantId: policy.tenantId, userId, purpose: 'creator_chat_visibility', revokedAt: null }, data: { revokedAt: new Date() } });
    return { enabled: true, accepted: false, version: policy.version };
  }
}
