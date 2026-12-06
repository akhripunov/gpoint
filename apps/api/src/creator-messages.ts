import { BadRequestException, Controller, Get, Headers, HttpException, NotFoundException, Param, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { erosIdentityFor, createErosEngineClient, type ErosEngineClient, type ErosSession } from './eros-adapter.js';
import { resolveSession } from './session.js';

const prisma = new PrismaClient();
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CreatorMessagesPolicy = { tenantId: string; version: string; historyFrom: Date };
export function creatorMessagesPolicy(env: NodeJS.ProcessEnv = process.env): CreatorMessagesPolicy | null {
  const tenantId = env.GPOINT_CHAT_POLICY_TENANT_ID ?? '';
  const version = env.GPOINT_CREATOR_MESSAGES_POLICY_VERSION ?? '';
  const historyFrom = env.GPOINT_CREATOR_MESSAGES_HISTORY_FROM ?? '';
  if (env.GPOINT_CREATOR_MESSAGES_ENABLED !== 'true' || !UUID.test(tenantId) || !/^[A-Za-z0-9._-]{1,64}$/.test(version) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(historyFrom) || !Number.isFinite(Date.parse(historyFrom))) return null;
  const parsedHistoryFrom = new Date(historyFrom);
  if (parsedHistoryFrom.toISOString().replace(/\.000Z$/, 'Z') !== historyFrom) return null;
  return { tenantId, version, historyFrom: parsedHistoryFrom };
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
  historyFrom?: Date,
) {
  const identity = erosIdentityFor({ userId: subscriberId, creatorId });
  return creatorTextSessions(await eros.sessions(identity.userId), instanceId)
    .filter((session) => !historyFrom || Date.parse(session.lastActiveAt) >= historyFrom.getTime())
    .map((session) => ({ id: session.sessionId, lastActiveAt: session.lastActiveAt }));
}

export async function buildCreatorInboxItems(
  rows: Array<{ userId: string; instanceId: string; user: { firstName: string | null; lastName: string | null; telegramUsername: string | null } }>,
  creatorId: string,
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
  historyFrom?: Date,
) {
  const result: Array<Awaited<ReturnType<typeof buildOneCreatorInboxItem>>> = [];
  for (let offset = 0; offset < rows.length; offset += 4) {
    result.push(...await Promise.all(rows.slice(offset, offset + 4).map((row) => buildOneCreatorInboxItem(row, creatorId, eros, historyFrom))));
  }
  return result;
}

async function buildOneCreatorInboxItem(
  row: { userId: string; instanceId: string; user: { firstName: string | null; lastName: string | null; telegramUsername: string | null } },
  creatorId: string,
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
  historyFrom?: Date,
) {
  const identity = erosIdentityFor({ userId: row.userId, creatorId });
  const sessions = creatorTextSessions(await eros.sessions(identity.userId), row.instanceId);
  const visibleSessions = sessions.filter((candidate) => !historyFrom || Date.parse(candidate.lastActiveAt) >= historyFrom.getTime());
  const session = visibleSessions[0];
  if (!session) return null;
  // Stock EROS exposes one user's sessions/history at a time; fetch one latest message per page row.
  const preview = await eros.history(identity.userId, session.sessionId, 1);
  const message = preview.messages.at(-1);
  const messageTime = message ? Date.parse(message.sent_at) : Number.NaN;
  if (historyFrom && (!message || !Number.isFinite(messageTime) || messageTime < historyFrom.getTime())) return null;
  return {
    id: session.sessionId,
    subscriberId: row.userId,
    subscriberName: [row.user.firstName, row.user.lastName].filter(Boolean).join(' ').trim() || (row.user.telegramUsername ? `@${row.user.telegramUsername}` : 'Subscriber'),
    sessionCount: visibleSessions.length,
    lastMessagePreview: message?.role === 'system_error' ? 'Message could not be processed.' : (message?.content ?? ''),
    lastMessageRole: message?.role === 'user' ? 'subscriber' as const : 'character' as const,
    lastMessageAt: message?.sent_at ?? session.lastActiveAt,
  };
}

export async function loadCreatorConversationPage(
  eros: Pick<ErosEngineClient, 'sessions' | 'history'>,
  input: { subscriberId: string; creatorId: string; instanceId: string; sessionId: string; before?: string; historyFrom?: Date },
) {
  const identity = erosIdentityFor({ userId: input.subscriberId, creatorId: input.creatorId });
  const session = creatorTextSessions(await eros.sessions(identity.userId), input.instanceId).find((candidate) => candidate.sessionId === input.sessionId);
  if (!session) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
  const parsedBefore = input.before?.startsWith('eros-before:') ? input.before.slice('eros-before:'.length) : undefined;
  if (input.before && !/^[A-Za-z0-9_-]{1,64}$/.test(parsedBefore ?? '')) throw new BadRequestException({ code: 'invalid_cursor' });
  const page = await eros.history(identity.userId, input.sessionId, 50, parsedBefore);
  const items = page.messages.filter((item) => !input.historyFrom || Date.parse(item.sent_at) >= input.historyFrom.getTime())
    .map((item) => ({ id: item.id, role: item.role === 'user' ? 'user' as const : 'assistant' as const, text: item.role === 'system_error' ? 'Message could not be processed. Please try again.' : item.content, occurredAt: item.sent_at }));
  const crossesHistoryBoundary = Boolean(input.historyFrom && page.messages.some((item) => {
    const sentAt = Date.parse(item.sent_at);
    return !Number.isFinite(sentAt) || sentAt < input.historyFrom!.getTime();
  }));
  return { items, nextCursor: page.messages.length === 50 && !crossesHistoryBoundary ? `eros-before:${page.messages[0].id}` : null };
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
    const where: any = { creatorId: creator.id };
    if (query) where.user = { is: { OR: [
          { firstName: { contains: query, mode: 'insensitive' } },
          { lastName: { contains: query, mode: 'insensitive' } },
          { telegramUsername: { contains: query, mode: 'insensitive' } },
        ] } };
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
    if (!eros && pageRows.length) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    let items: Awaited<ReturnType<typeof buildCreatorInboxItems>>;
    try { items = eros ? await buildCreatorInboxItems(pageRows, creator.id, eros, policy.historyFrom) : []; }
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
    const policy = this.policy();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(subscriberId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const creator = await this.ownedCreator(ownerId);
    const mapping = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId: subscriberId, creatorId: creator.id } },
      select: { userId: true, instanceId: true },
    });
    if (!mapping) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const eros = createErosEngineClient();
    if (!eros) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    try {
      const items = await buildCreatorSessionSummaries(eros, subscriberId, creator.id, mapping.instanceId, policy.historyFrom);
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
    const policy = this.policy();
    if (!UUID.test(sessionId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const creator = await this.ownedCreator(ownerId);
    const mapping = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId: subscriberId, creatorId: creator.id } },
      select: { userId: true, instanceId: true },
    });
    if (!mapping) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND' });
    const eros = createErosEngineClient();
    if (!eros) throw new HttpException({ code: 'CREATOR_MESSAGES_UNAVAILABLE' }, 503);
    try {
      const page = await loadCreatorConversationPage(eros, { subscriberId, creatorId: creator.id, instanceId: mapping.instanceId, sessionId, before, historyFrom: policy.historyFrom });
      await this.ownedCreator(ownerId);
      return page;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      safeErosError(error);
    }
  }

}
