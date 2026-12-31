import { withOwnerTestSend } from './owner-test-relationship-reset.js';
import { contentTrait, noPublicationTrait, refersToPreviousAwareness, retrieveContentAwareness } from './content-awareness.js';
import { giftPurchaseEnvironment } from './gift-policy.js';
import { loadGiftTrait } from './gift-awareness.js';
import { revenueEnabled, stageRevenueExchange, completeRevenueExchange } from './creator-revenue.js';
import { PRO_PLAN } from './premium-plans.js';
import { reserveAiBudget, type AiAccessTier } from './ai-cost-control.js';
import { observeMonetizationAccess } from './monetization-readiness.js';
import { assertChatAccess, beginReferralTracking, finishReferralTracking } from './user-referral.js';
import { BadRequestException, Body, Controller, Get, Headers, HttpException, NotFoundException, Param, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { publicCreator } from './core-v2.js';
import { FixedWindowRateLimiter } from './rate-limit.js';
import { isWebSession, resolveSession, resolveVerifiedTelegramProductionSession, resolveVerifiedTelegramTestSession } from './session.js';
import { productionMonetizationConfigured, telegramIdentityFingerprint } from './monetization-environment.js';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';
import { isAllowedCodexMessageRequest, isCodexOwnerAllowed, parseCodexOwnerUserIds, parseCodexTestCreatorIds, resolveCodexMessageSession, resolveCodexTestPersonaManagementSession } from './codex-chat-auth.js';
import { ownsHiddenDraftTestPersona } from './codex-test-persona.js';
import { decodeErosCursor, encodeErosCursor, ErosAdapterError, ErosGhostedError, confirmedErosGhost, createErosEngineClient, erosIdentityFor, erosTestCreatorIds, isErosChatAllowed, isGpointOwnedErosMode, isGpointOwnedChatIdentity, isSyntheticErosPair, prepareErosRelationship, markErosAssistantMessagesRead, markErosAssistantMessagesReadThrough, erosInboxLastMessageSummary, unreadErosAssistantCounts, resolveErosRelationshipInstanceId, recordErosAssistantMessage, syncErosAssistantMessageStates, erosAssistantReadAtById } from './eros-adapter.js';
import { creatorServiceNotice, acceptCreatorServiceNotice } from './creator-messages.js';
import { withOptionalCreatorPolicyNotice } from './creator-policy-notice.js';
import { isGpointMessageAgeEligible, loadGpointAgeAssurance, loadGpointChatState, recordGpointChatConsent, recordGpointSelfAttestation, revokeGpointChatConsent } from './gpoint-chat-store.js';
import { authenticatedTelegramStarsTestUser, telegramStarsTestMode } from './telegram-stars.js';
import { pointsPolicyApproved } from './points-policy.js';
import { discardGhostedExchangeIntents } from './points-recovery.js';
import { attachPointsSession, pointsPayloadHash, pointsReplay, reservePoints, settlePoints } from './points-store.js';

const prisma = new PrismaClient();
const sendLimiter = new FixedWindowRateLimiter(30, 60_000);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EROS_MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CREATOR_INCLUDE = { profile: true, telegramChannel: { select: { status: true, title: true, username: true, description: true } }, vipOffers: { where: { status: 'ACTIVE' }, take: 1 } } as const;

const erosRelationshipStore = {
  async getInstanceId(userId: string, creatorId: string): Promise<string | null> {
    const row = await prisma.erosRelationshipMapping.findUnique({
      where: { userId_creatorId: { userId, creatorId } },
      select: { instanceId: true },
    });
    return row?.instanceId ?? null;
  },
  async saveInstanceId(userId: string, creatorId: string, instanceId: string): Promise<void> {
    await prisma.erosRelationshipMapping.upsert({
      where: { userId_creatorId: { userId, creatorId } },
      create: { userId, creatorId, instanceId },
      update: { instanceId },
    });
  },
};

async function prepareErosChat(userId: string, creator: { id: string; displayName: string; profile?: { bio?: string | null; tagsJson?: string | null; erosGenomeId?: string | null; isTestPersona?: boolean } | null }) {
  const client = createErosEngineClient();
  if (!client) throw new ErosAdapterError('eros_disabled');
  return prepareErosRelationship(client, erosRelationshipStore, {
    userId,
    creator: { id: creator.id, displayName: creator.displayName, genomeId: creator.profile?.erosGenomeId, testPersona: creator.profile?.isTestPersona === true },
  });
}

async function canRouteErosChat(userId: string, creator: { id: string; slug: string; profile?: { status?: string | null } | null }): Promise<boolean> {
  if (!isErosChatAllowed(userId, creator.id)) return false;
  const ownedMode = isGpointOwnedErosMode();
  if (!ownedMode) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { telegramUsername: true } });
    if (!user || !isSyntheticErosPair(user, { slug: creator.slug, profileStatus: creator.profile?.status ?? '' })) return false;
  }
  if (gpointChatPolicyPilot(userId, creator.id)) {
    const state = await loadGpointChatState(prisma, userId);
    if (!isGpointMessageAgeEligible(state)) return false;
  }
  const legacy = await prisma.gpointLegacyConversationFence.findFirst({ where: { userId, creatorId: creator.id }, select: { id: true } });
  return !legacy;
}

function gpointChatPolicyPilot(userId: string, creatorId: string): boolean {
  if (isGpointOwnedErosMode()) return isGpointOwnedChatIdentity(userId, creatorId);
  return Boolean(process.env.GPOINT_CHAT_POLICY_TENANT_ID) && isErosChatAllowed(userId, creatorId);
}

function gpointChatPolicyCreator(userId: string): string | null {
  if (isGpointOwnedErosMode() && /^[A-Za-z0-9_-]{1,64}$/.test(userId)) return userId;
  return erosTestCreatorIds().find((creatorId) => gpointChatPolicyPilot(userId, creatorId)) ?? null;
}

async function sendErosMessage(userId: string, creatorId: string, creator: {
  id: string; displayName: string;
  profile?: { bio?: string | null; tagsJson?: string | null; erosGenomeId?: string | null; isTestPersona?: boolean } | null;
}, clientMessageId: string, text: string, trackReferral = false, verifiedRevenueUser = false,
  points?: { dispatch: (erosUserId: string, sessionId: string) => Promise<void>; complete: (responseId: string) => Promise<void>; ghost: () => Promise<void> }, postId?: string, web = false) {
  return withOwnerTestSend(prisma, { ownerUserId: userId, creatorId }, async (dispatch) => {
  const { identity, session } = await prepareErosChat(userId, creator);
  const eros = createErosEngineClient();
  if (!eros) throw new ErosAdapterError('eros_disabled');
  await dispatch({ erosUserId: identity.userId, sessionId: session.sessionId });
  const tracked = trackReferral && await beginReferralTracking(prisma, userId, identity.userId, session.sessionId, clientMessageId);
  const revenueTracked = verifiedRevenueUser && trackReferral && revenueEnabled() && !creator.profile?.isTestPersona &&
    await stageRevenueExchange(prisma, userId, creatorId, session.sessionId, clientMessageId);
  if (points) await points.dispatch(identity.userId, session.sessionId);
  // Retrieval failures must not block an ordinary conversation or change billing.
  const previous = await prisma.contentAwarenessConversation.findUnique({ where: { userId_creatorId: { userId, creatorId } } }).catch(() => null);
  const context = await retrieveContentAwareness(prisma, { creatorId, text, postId, web,
    previousPostId: refersToPreviousAwareness(text) ? previous?.postId : undefined }).catch(() => []);
  const trait = contentTrait(context, text) ?? noPublicationTrait(text, context, postId);
  // A new request, failed search or topic change must not leave the old post
  // available as the referent of a later pronoun, even if Eros ghosts.
  if (previous && context[0]?.postId !== previous.postId) {
    await prisma.contentAwarenessConversation.deleteMany({ where: {
      userId, creatorId, postId: previous.postId
    } }).catch(() => undefined);
  }
  const giftTrait = await loadGiftTrait(prisma, userId, creatorId, productionMonetizationConfigured() ? 'PRODUCTION' : 'TEST').catch(() => undefined);
  let response: Awaited<ReturnType<typeof eros.sendMessage>>;
  try {
    response = await eros.sendMessage(identity.userId, session.sessionId, clientMessageId, text, {
      creatorId: identity.creatorId, instanceId: identity.relationshipId,
    }, { ...(trait ? { contentTrait: trait } : {}), ...(giftTrait ? { giftTrait } : {}) });
  } catch (error) {
    if (!(error instanceof ErosGhostedError) ||
        !await confirmedErosGhost(eros, identity.userId, session.sessionId, clientMessageId)) throw error;
    if (points) await points.ghost();
    await discardGhostedExchangeIntents(prisma, userId, creatorId, session.sessionId, clientMessageId);
    return { status: 'ghosted' as const, userMessageId: clientMessageId };
  }
  if (context.length) await prisma.contentAwarenessConversation.upsert({
    where: { userId_creatorId: { userId, creatorId } },
    create: { userId, creatorId, postId: context[0].postId },
    update: { postId: context[0].postId }
  }).catch(() => undefined);
  if (points) await points.complete(response.id);
  // Keep the existing relationship index ordered by recent activity; message bodies stay in Eros.
  await erosRelationshipStore.saveInstanceId(userId, creatorId, identity.relationshipId);
  await recordErosAssistantMessage(prisma, userId, creatorId, session.sessionId, response.id);
  if (revenueTracked) {
    // Eros timestamps are authoritative on retries; a replay must never move activity into a later period.
    try {
      const history = await eros.history(identity.userId, session.sessionId, 50);
      const { completedReferralExchange } = await import('./user-referral.js');
      const match = completedReferralExchange(history.messages, clientMessageId);
      if (match && match.responseId === response.id)
        await completeRevenueExchange(prisma, userId, creatorId, session.sessionId, clientMessageId, match.responseId, match.completedAt);
    } catch { console.warn('CREATOR_REVENUE_WRITE_PENDING'); }
  }
  if (tracked) await finishReferralTracking(prisma, tracked, userId, clientMessageId, response.id);
  return { status: 'completed' as const, userMessageId: clientMessageId,
    response: { id: response.id, role: 'assistant' as const, text: response.text, occurredAt: new Date().toISOString(), incomingReadAt: null } };
  }, clientMessageId);
}

async function findErosSession(userId: string, creatorId: string, testPersona = false): Promise<{ userId: string; sessionId: string } | null> {
  const identity = erosIdentityFor({ userId, creatorId, testPersona });
  const client = createErosEngineClient();
  if (!client) return null;
  const instanceId = await resolveErosRelationshipInstanceId(erosRelationshipStore, userId, creatorId);
  if (!instanceId) return null;
  const sessions = await client.sessions(identity.userId);
  const session = sessions
    .filter((item) => item.channel === 'text' && item.instanceId === instanceId)
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt))[0];
  return session ? { userId: identity.userId, sessionId: session.sessionId } : null;
}

async function localErosConversations(userId: string) {
  const ownedMode = isGpointOwnedErosMode();
  const mappings = ownedMode
    ? await prisma.erosRelationshipMapping.findMany({ where: { userId }, select: { creatorId: true } })
    : [];
  const creatorIds = ownedMode
    ? [...new Set(mappings.map((row) => row.creatorId))]
    : erosTestCreatorIds().filter((creatorId) => isErosChatAllowed(userId, creatorId));
  if (!creatorIds.length) return [];
  const user = ownedMode ? null : await prisma.user.findUnique({ where: { id: userId }, select: { telegramUsername: true } });
  if (!ownedMode && !user) return [];
  const state = await loadGpointChatState(prisma, userId);
  if (!isGpointMessageAgeEligible(state)) return [];
  const client = createErosEngineClient();
  if (!client) return [];
  const mappedUser = erosIdentityFor({ userId, creatorId: creatorIds[0] }).userId;
  const sessions = await client.sessions(mappedUser);
  const creators = (await prisma.creator.findMany({ where: { id: { in: creatorIds }, profile: { status: 'APPROVED', isTestPersona: false } }, include: CREATOR_INCLUDE }))
    .filter((creator) => ownedMode || isSyntheticErosPair(user!, { slug: creator.slug, profileStatus: creator.profile?.status ?? '' }));
  const legacy = await prisma.gpointLegacyConversationFence.findMany({
    where: { userId, creatorId: { in: creators.map((creator) => creator.id) } },
    select: { creatorId: true },
  });
  const fenced = new Set(legacy.map((row) => row.creatorId));
  const routedCreators = creators.filter((creator) => !fenced.has(creator.id));
  const relationshipMappings = await prisma.erosRelationshipMapping.findMany({
    where: { userId, creatorId: { in: routedCreators.map((creator) => creator.id) } },
    select: { creatorId: true, instanceId: true },
  });
  const routedCreatorById = new Map(routedCreators.map((creator) => [creator.id, creator]));
  const creatorByInstance = new Map(relationshipMappings.flatMap((mapping) => {
    const creator = routedCreatorById.get(mapping.creatorId);
    return creator ? [[mapping.instanceId, creator] as const] : [];
  }));
  const matchingSessions = sessions.filter((session) => session.channel === 'text' && session.instanceId !== null && creatorByInstance.has(session.instanceId));
  const newestByCreator = new Map<string, { sessionId: string; lastActiveAt: string }>();
  for (const session of matchingSessions) {
    if (session.instanceId === null) continue;
    const creator = creatorByInstance.get(session.instanceId)!;
    const previous = newestByCreator.get(creator.id);
    if (!previous || Date.parse(session.lastActiveAt) > Date.parse(previous.lastActiveAt)) {
      newestByCreator.set(creator.id, { sessionId: session.sessionId, lastActiveAt: session.lastActiveAt });
    }
  }
  const selected = routedCreators.filter((creator) => newestByCreator.has(creator.id));
  const avatars = await connectedTelegramChannelAvatarUrls(selected.map((creator) => creator.id), prisma);
  const selectedSessions = selected.map((creator) => ({ creator, ...newestByCreator.get(creator.id)! }));
  const histories = await Promise.all(selectedSessions.map(async ({ creator, sessionId }) => {
    const identity = erosIdentityFor({ userId, creatorId: creator.id });
    const history = await client.history(identity.userId, sessionId, 50);
    await syncErosAssistantMessageStates(prisma, userId, creator.id, sessionId, history.messages);
    return { creator, sessionId, history };
  }));
  const unreadCounts = await unreadErosAssistantCounts(prisma, userId, selectedSessions.map(({ creator, sessionId }) => ({ creatorId: creator.id, sessionId })));
  return Promise.all(histories.map(async ({ creator, sessionId, history }) => {
    const latest = history.messages.at(-1);
    if (!latest) return null;
    const dto = await publicCreator(creator);
    const summary = erosInboxLastMessageSummary(latest);
    return {
      creator: messageThreadCreatorDto(dto, avatars.get(creator.id) ?? null),
      ...summary,
      lastMessageAt: latest.sent_at,
      unreadCount: unreadCounts.get(sessionId) ?? 0,
    };
  })).then((rows) => rows.filter((row) => row !== null));
}

export function mapErosError(error: unknown): HttpException {
  if (error instanceof ErosAdapterError) {
    const status = error.status >= 400 && error.status < 500 ? error.status : 503;
    return new HttpException({ code: 'EROS_UNAVAILABLE', reason: error.code }, status);
  }
  return new HttpException({ code: 'EROS_UNAVAILABLE' }, 503);
}

async function requireMessageAgeAssurance(userId: string): Promise<void> {
  const state = await loadGpointChatState(prisma, userId);
  assertMessageAgeAssurance(state);
  if (!isGpointMessageAgeEligible(state)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 503);
}

export function messageThreadCreatorDto(creator: { id: string; slug: string; displayName: string; verified: boolean; avatarUrl?: string | null }, channelAvatarUrl: string | null = null) {
  return { id: creator.id, slug: creator.slug, displayName: creator.displayName, avatarUrl: channelAvatarUrl, verified: creator.verified };
}

export function assertMessageAgeAssurance(state: { ageAssuranceRequired: boolean }): void {
  if (state.ageAssuranceRequired) throw new HttpException({ code: 'AGE_ASSURANCE_REQUIRED' }, 403);
}

export function validateReadBatch(body: unknown, allowErosMessageIds = false): string[] {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'messageIds')) throw new BadRequestException({ code: 'invalid_read_batch' });
  const ids = (body as { messageIds?: unknown }).messageIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || ids.some(id => typeof id !== 'string' ||
      (!UUID_PATTERN.test(id) && !(allowErosMessageIds && EROS_MESSAGE_ID_PATTERN.test(id))))) throw new BadRequestException({ code: 'invalid_read_batch' });
  return [...new Set(ids.map((id: string) => UUID_PATTERN.test(id) ? id.toLowerCase() : id))];
}

export function publicUnreadSummary(rows: Array<{ gpointCharacterId: string; unreadCount: number }>, eligible: ReadonlySet<string>) {
  const items = rows.filter(row => eligible.has(row.gpointCharacterId)).map(row => {
    if (!Number.isSafeInteger(row.unreadCount) || row.unreadCount < 0) throw new HttpException({ code: 'MESSAGES_TEMPORARILY_UNAVAILABLE' }, 503);
    return { creatorId: row.gpointCharacterId, unreadCount: row.unreadCount };
  });
  const totalUnread = items.reduce((sum, row) => sum + row.unreadCount, 0);
  if (!Number.isSafeInteger(totalUnread)) throw new HttpException({ code: 'MESSAGES_TEMPORARILY_UNAVAILABLE' }, 503);
  return { totalUnread, items };
}

function authenticatedUser(headers: Record<string, string | undefined>): string {
  const id = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
  if (!id) throw new UnauthorizedException();
  return id;
}

type AuthenticatedMessageUser = { userId: string; testPersonaManagement: boolean };

async function authenticatedMessageUser(headers: Record<string, string | undefined>, creatorId: string, action: 'read' | 'send', method: string, path: string): Promise<AuthenticatedMessageUser> {
  const token = headers.authorization?.replace(/^Bearer\s+/i, '');
  const sessionUserId = resolveSession(token);
  if (sessionUserId) return { userId: sessionUserId, testPersonaManagement: false };
  if (!isAllowedCodexMessageRequest(method, path, creatorId)) throw new UnauthorizedException();
  const ownerUserIds = parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS);
  const scoped = await resolveCodexMessageSession(token, creatorId, action, {
    now: Date.now,
    ownerUserIds,
    findByAccessTokenHash: async hash => {
      const row = await prisma.codexChatConnection.findUnique({ where: { accessTokenHash: hash } });
      return row ? { id: row.id, userId: row.userId, creatorId: row.creatorId, accessTokenHash: row.accessTokenHash, accessExpiresAt: row.accessExpiresAt, revokedAt: row.revokedAt } : null;
    },
    isCurrentCreatorOwner: async (userId, currentCreatorId) => Boolean(await prisma.creatorOwner.findFirst({ where: { userId, creatorId: currentCreatorId }, select: { creatorId: true } })),
  });
  if (scoped && isCodexOwnerAllowed(scoped.userId, ownerUserIds)) return { userId: scoped.userId, testPersonaManagement: false };
  const testManagement = await resolveCodexTestPersonaManagementSession(token, creatorId, {
    now: Date.now,
    ownerUserIds,
    findByAccessTokenHash: async hash => {
      const row = await prisma.codexTestPersonaGrant.findUnique({ where: { accessTokenHash: hash } });
      return row ? { id: row.id, userId: row.userId, accessTokenHash: row.accessTokenHash, accessExpiresAt: row.accessExpiresAt, revokedAt: row.revokedAt } : null;
    },
    ownsHiddenDraftTestPersona: (userId, selectedCreatorId) => ownsHiddenDraftTestPersona(prisma, userId, selectedCreatorId),
  });
  if (testManagement) return { userId: testManagement.userId, testPersonaManagement: true };
  throw new UnauthorizedException();
}

export function giftMessagePreview(giftName: string): string {
  const name = giftName.trim();
  return /(?:^|\s)gift$/i.test(name) ? name : `${name} gift`;
}

// A profile gift can arrive before the first Eros session exists.
async function includeGiftConversations(userId: string, conversations: Awaited<ReturnType<typeof localErosConversations>>) {
  const state = await loadGpointChatState(prisma, userId);
  if (!isGpointMessageAgeEligible(state)) return conversations;
  const gifts = await prisma.giftOrder.findMany({ where: { senderId: userId, source: 'profile',
    environment: productionMonetizationConfigured() ? 'PRODUCTION' : 'TEST',
    deliveryStatus: 'DELIVERED', payment: { status: 'PAID' }, deliveredAt: { not: null } },
    orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }], take: 100,
    select: { recipientCreatorId: true, giftName: true, deliveredAt: true, reactionText: true, reactionAt: true, reactionStatus: true } });
  if (!gifts.length) return conversations;
  const latest = new Map<string, typeof gifts[number]>();
  for (const gift of gifts) if (!latest.has(gift.recipientCreatorId)) latest.set(gift.recipientCreatorId, gift);
  const creators = await prisma.creator.findMany({ where: { id: { in: [...latest.keys()] }, profile: { status: 'APPROVED', isTestPersona: false } }, include: CREATOR_INCLUDE });
  const avatars = await connectedTelegramChannelAvatarUrls(creators.map(c => c.id), prisma);
  const byCreator = new Map(conversations.map(c => [c.creator.id, c]));
  for (const creator of creators) {
    if (!await canRouteErosChat(userId, creator)) continue;
    const gift = latest.get(creator.id)!;
    const at = gift.reactionStatus === 'READY' && gift.reactionText && gift.reactionAt ? gift.reactionAt : gift.deliveredAt;
    if (!at) continue;
    const previous = byCreator.get(creator.id);
    if (previous && Date.parse(previous.lastMessageAt) >= at.getTime()) continue;
    const dto = await publicCreator(creator);
    byCreator.set(creator.id, { creator: messageThreadCreatorDto(dto, avatars.get(creator.id) ?? null),
      lastMessagePreview: gift.reactionStatus === 'READY' && gift.reactionText ? gift.reactionText.slice(0, 240) : giftMessagePreview(gift.giftName),
      lastMessageRole: gift.reactionStatus === 'READY' && gift.reactionText ? 'assistant' : 'user',
      lastMessageAt: at.toISOString(), unreadCount: previous?.unreadCount ?? 0 });
  }
  return [...byCreator.values()].sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
}


async function findApprovedCreator(id: string, userId: string, testPersonaManagement = false) {
  const creator = await prisma.creator.findFirst({
    where: { id, OR: [{ profile: { status: 'APPROVED', isTestPersona: false } }, { profile: { status: 'DRAFT', isTestPersona: true }, owners: { some: { userId } } }] },
    include: CREATOR_INCLUDE,
  });
  if (!creator) throw new NotFoundException({ code: 'CREATOR_UNAVAILABLE' });
  if (creator.profile?.isTestPersona && (!isCodexOwnerAllowed(userId, parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS)) || (!testPersonaManagement && !parseCodexTestCreatorIds(process.env.GPOINT_CODEX_TEST_CREATOR_IDS).has(id)))) throw new NotFoundException({ code: 'CREATOR_UNAVAILABLE' });
  return creator;
}

@Controller('messages')
export class MessagesController {
  @Get('unread')
  async unread(@Headers() headers: Record<string, string | undefined>) {
    const userId = authenticatedUser(headers);
    if (!gpointChatPolicyCreator(userId)) return { totalUnread: 0, items: [] };
    try {
      const conversations = await localErosConversations(userId);
      return publicUnreadSummary(
        conversations.map((item) => ({ gpointCharacterId: item.creator.id, unreadCount: item.unreadCount })),
        new Set(conversations.map((item) => item.creator.id)),
      );
    } catch (error) { if (error instanceof HttpException) throw error; throw mapErosError(error); }
  }

  @Post('creator/:creatorId/read')
  async read(@Param('creatorId') creatorId: string, @Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    const userId = authenticatedUser(headers);
    const through = body && typeof body === 'object' && !Array.isArray(body) && 'throughMessageId' in body
      ? (body as { throughMessageId: unknown }).throughMessageId : undefined;
    const cursor = through !== undefined ? (body as { cursor?: unknown }).cursor : undefined;
    if (through !== undefined && (
      Object.keys(body as object).some(key => key !== 'throughMessageId' && key !== 'cursor') ||
      typeof through !== 'string' || !EROS_MESSAGE_ID_PATTERN.test(through) ||
      (cursor !== undefined && (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 1024))
    )) {
      throw new BadRequestException({ code: 'invalid_read_batch' });
    }
    const ids = through === undefined ? validateReadBatch(body, true) : null;
    try {
      const creator = await findApprovedCreator(creatorId, userId);
      if (isErosChatAllowed(userId, creatorId)) {
        await requireMessageAgeAssurance(userId);
        if (await canRouteErosChat(userId, creator)) {
          const session = await findErosSession(userId, creatorId, creator.profile?.isTestPersona === true);
          if (!session) {
            if (through !== undefined) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 404);
            return { acknowledgedMessageIds: [] };
          }
          if (typeof through === 'string') {
            const client = createErosEngineClient();
            if (!client) throw new ErosAdapterError('eros_disabled');
            return await markErosAssistantMessagesReadThrough(prisma, client, userId, creatorId, session.sessionId, session.userId, through, process.env.EROS_JWT_SECRET ?? '', cursor as string | undefined);
          }
          const acknowledgedMessageIds = await markErosAssistantMessagesRead(prisma, userId, creatorId, session.sessionId, ids!);
          return { acknowledgedMessageIds };
        }
      }
      if (through !== undefined) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
      return { acknowledgedMessageIds: [] };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof ErosAdapterError) throw mapErosError(error);
      throw mapErosError(error);
    }
  }

  @Get('state')
  async state(@Headers() headers: Record<string, string | undefined>) {
    const userId = authenticatedUser(headers);
    const state = await loadGpointChatState(prisma, userId);
    if (productionMonetizationConfigured()) {
      const verified = resolveVerifiedTelegramProductionSession(headers.authorization?.replace(/^Bearer\s+/i, ''), telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!));
      const user = verified === userId ? await prisma.user.findUnique({ where: { id: userId }, select: { telegramUserId: true } }) : null;
      return user && giftPurchaseEnvironment(user.telegramUserId.toString()) === 'PRODUCTION' ? { ...state, giftTestEnabled: true } : state;
    }
    if (!telegramStarsTestMode() || !process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN) return state;
    const testUser = await authenticatedTelegramStarsTestUser(headers).catch(() => null);
    return testUser ? { ...state, giftTestEnabled: true } : state;
  }

  @Post('consent')
  async consent(@Headers() headers: Record<string, string | undefined>, @Body() body: { chatHistory?: unknown; longTermMemory?: unknown; termsAccepted?: unknown; privacyAccepted?: unknown; termsVersion?: unknown; privacyVersion?: unknown; disclosureVersion?: unknown }) {
    const userId = authenticatedUser(headers);
    if (!gpointChatPolicyCreator(userId)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
    return recordGpointChatConsent(prisma, userId, {
      chatHistory: body?.chatHistory,
      longTermMemory: body?.longTermMemory,
      termsAccepted: body?.termsAccepted,
      privacyAccepted: body?.privacyAccepted,
      termsVersion: body?.termsVersion,
      privacyVersion: body?.privacyVersion,
      disclosureVersion: body?.disclosureVersion,
    });
  }

  @Post('consent/revoke')
  async revokeConsent(@Headers() headers: Record<string, string | undefined>, @Body() body: { purpose?: unknown }) {
    const userId = authenticatedUser(headers);
    if (!gpointChatPolicyCreator(userId)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
    if (body?.purpose !== 'chat_history' && body?.purpose !== 'long_term_memory') throw new BadRequestException({ code: 'invalid_consent_purpose' });
    return revokeGpointChatConsent(prisma, userId, body.purpose);
  }

  @Get()
  async inbox(@Headers() headers: Record<string, string | undefined>, @Query('cursor') _cursor?: string) {
    const userId = authenticatedUser(headers);
    if (!gpointChatPolicyCreator(userId)) return { items: [], nextCursor: null };
    try {
      const conversations = await localErosConversations(userId);
      return { items: await includeGiftConversations(userId, conversations).catch(() => conversations), nextCursor: null };
    }
    catch (error) { if (error instanceof HttpException) throw error; throw mapErosError(error); }
  }

  @Get('creator/:creatorId')
  async history(
    @Param('creatorId') creatorId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Query('cursor') cursor?: string,
    @Query('limit') limitValue?: string,
    @Req() request?: { method?: string; url?: string },
  ) {
    const auth = await authenticatedMessageUser(headers, creatorId, 'read', request?.method ?? 'GET', request?.url ?? `/messages/creator/${encodeURIComponent(creatorId)}`);
    const { userId, testPersonaManagement } = auth;
    const limit = limitValue === undefined ? 50 : Number(limitValue);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException({ code: 'invalid_limit' });
    const creator = await findApprovedCreator(creatorId, userId, testPersonaManagement);
    try {
      if (!isErosChatAllowed(userId, creatorId)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
      await requireMessageAgeAssurance(userId);
      if (!await canRouteErosChat(userId, creator)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
      const session = await findErosSession(userId, creatorId, creator.profile?.isTestPersona === true);
      const dto = await publicCreator(creator);
      if (!session) return { creator: dto, items: [], nextCursor: null, unreadCount: 0 };
      const before = decodeErosCursor(cursor);
      const client = createErosEngineClient();
      if (!client) throw new ErosAdapterError('eros_disabled');
      const history = await client.history(session.userId, session.sessionId, limit, before);
      await syncErosAssistantMessageStates(prisma, userId, creatorId, session.sessionId, history.messages);
      const readAtById = await erosAssistantReadAtById(prisma, userId, creatorId, session.sessionId, history.messages.filter((item) => item.role === 'assistant').map((item) => item.id));
      const pageSize = Math.min(limit, 50);
      const unreadCounts = await unreadErosAssistantCounts(prisma, userId, [{ creatorId, sessionId: session.sessionId }]);
      return {
        creator: dto,
        unreadCount: unreadCounts.get(session.sessionId) ?? 0,
        items: history.messages.filter(item => item.role === 'user' || item.role === 'assistant' || item.role === 'system_error').map(item => ({
          id: item.id,
          role: item.role === 'system_error' ? 'system' : item.role,
          text: item.role === 'system_error' ? 'Сообщение не удалось обработать. Попробуйте ещё раз.' : item.content,
          ...(item.role === 'user' && item.client_msg_id ? { clientMessageId: item.client_msg_id } : {}),
          occurredAt: item.sent_at,
          ...(item.reaction && item.role !== 'system_error' ? { reaction: { emoji: item.reaction.emoji, reactedAt: item.reaction.reacted_at } } : {}),
          incomingReadAt: item.role === 'assistant' ? readAtById.get(item.id) ?? null : null,
        })),
        nextCursor: history.messages.length === pageSize ? encodeErosCursor(history.messages[0].id) : null,
      };
    } catch (error) { if (error instanceof HttpException) throw error; throw mapErosError(error); }
  }

  @Post('creator/:creatorId')
  async send(
    @Param('creatorId') creatorId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: { clientMessageId?: unknown; text?: unknown; postId?: unknown },
    @Req() request?: { method?: string; url?: string },
  ) {
    const auth = await authenticatedMessageUser(headers, creatorId, 'send', request?.method ?? 'POST', request?.url ?? `/messages/creator/${encodeURIComponent(creatorId)}`);
    const { userId, testPersonaManagement } = auth;
    if (typeof body?.clientMessageId !== 'string' || !UUID_PATTERN.test(body.clientMessageId) || typeof body.text !== 'string') throw new BadRequestException({ code: 'invalid_message' });
    if (body.postId !== undefined && (typeof body.postId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(body.postId))) throw new BadRequestException({ code: 'invalid_post_id' });
    const text = body.text.trim();
    if (!text || text.length > 4000) throw new BadRequestException({ code: 'invalid_message' });
    if (!sendLimiter.allow(`messages:${userId}`)) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    const creator = await findApprovedCreator(creatorId, userId, testPersonaManagement);
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new UnauthorizedException();
    try {
      if (!isErosChatAllowed(userId, creatorId)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
      await requireMessageAgeAssurance(userId);
      if (!await canRouteErosChat(userId, creator)) throw new HttpException({ code: 'CHAT_UNAVAILABLE' }, 403);
      if (productionMonetizationConfigured() && process.env.GPOINT_MONETIZATION_SCOPE === 'all' &&
          process.env.GPOINT_POINTS_ENFORCEMENT === 'true' && !pointsPolicyApproved()) {
        throw new HttpException({ code: 'POINTS_CONFIGURATION_UNAVAILABLE' }, 503);
      }
      if (!testPersonaManagement && !creator.profile?.isTestPersona && !await assertChatAccess(prisma, userId)) {
        throw new HttpException({ code: 'FREE_ACCESS_EXPIRED' }, 403);
      }
      if (!testPersonaManagement && !creator.profile?.isTestPersona) await observeMonetizationAccess(prisma, userId);
      let tier: AiAccessTier = 'free';
      if (process.env.GPOINT_AI_COST_CONTROL === 'true' || productionMonetizationConfigured()) {
        const now = new Date();
        const paid = await prisma.premiumSubscriptionPeriod.findFirst({ where: { subscription: { userId }, refundedAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, select: { subscription: { select: { planVersion: true } } } });
        const referral = paid ? null : await prisma.userAccessEntitlement.findUnique({ where: { userId }, select: { referralSeconds: true } });
        tier = paid ? (paid.subscription.planVersion === PRO_PLAN ? 'pro' : 'plus') : referral && referral.referralSeconds > 0 ? 'referral' : 'free';
      }
      const usePoints = pointsPolicyApproved() && !testPersonaManagement && !creator.profile?.isTestPersona;
      const releaseBudget = usePoints ? async () => {} : await reserveAiBudget(userId, tier);
      if (!releaseBudget) throw new HttpException({ code: 'AI_BUDGET_LIMITED' }, 429);
      try {
        const token = headers.authorization?.replace(/^Bearer\s+/i, '');
        const verifiedRevenueUser = revenueEnabled() && (productionMonetizationConfigured()
          ? resolveVerifiedTelegramProductionSession(token, telegramIdentityFingerprint(process.env.TELEGRAM_BOT_TOKEN!)) === userId
          : process.env.NODE_ENV === 'test' && resolveVerifiedTelegramTestSession(token) === userId);
        const clientMessageId = body.clientMessageId;
        const pending = { status: 'pending' as const, userMessageId: clientMessageId };
        const claim = usePoints ? await reservePoints(prisma, { userId, creatorId, clientMessageId, payloadHash: pointsPayloadHash(text) }) : null;
        if (claim?.kind === 'limited') throw new HttpException({ code: 'POINTS_EXHAUSTED' }, 429);
        if (claim?.kind === 'conflict') throw new HttpException({ code: 'MESSAGE_ID_CONFLICT' }, 409);
        if (claim?.kind === 'pending') return pending;
        if (claim?.kind === 'reconcile') {
          const eros = createErosEngineClient();
          if (!eros || !await confirmedErosGhost(eros, claim.erosUserId, claim.sessionId, clientMessageId)) return pending;
          if (claim.status === 'RESERVED') {
            if (!claim.token || !await settlePoints(prisma, userId, clientMessageId, { releaseToken: claim.token })) return pending;
          }
          await discardGhostedExchangeIntents(prisma, userId, creatorId, claim.sessionId, clientMessageId);
          return { status: 'ghosted' as const, userMessageId: clientMessageId };
        }
        if (claim?.kind === 'replay') {
          const replay = await pointsReplay(prisma, userId, clientMessageId);
          const eros = createErosEngineClient();
          if (!replay?.erosUserId || !replay.sessionId || !replay.responseId || !eros) return pending;
          const history = await eros.history(replay.erosUserId, replay.sessionId, 50, undefined, replay.responseId);
          const message = history.messages.find(m => m.id === replay.responseId && m.role === 'assistant');
          return message ? { status: 'completed' as const, userMessageId: clientMessageId,
            response: { id: message.id, role: 'assistant' as const, text: message.content, occurredAt: message.sent_at, incomingReadAt: null } } : pending;
        }
        let dispatched = false;
        const hooks = claim?.kind === 'reserved' ? {
          dispatch: async (erosUserId: string, sessionId: string) => {
            await attachPointsSession(prisma, userId, clientMessageId, claim.token, erosUserId, sessionId);
            dispatched = true;
          },
          complete: async (responseId: string) => { await settlePoints(prisma, userId, clientMessageId, { responseId }); },
          ghost: async () => {
            if (!await settlePoints(prisma, userId, clientMessageId, { releaseToken: claim.token })) throw new ErosAdapterError('points_lease_lost');
          },
        } : undefined;
        let result;
        try {
          result = await sendErosMessage(userId, creatorId, creator, clientMessageId, text, !testPersonaManagement && !creator.profile?.isTestPersona, verifiedRevenueUser, hooks, typeof body.postId === 'string' ? body.postId : undefined, isWebSession(token));
        } catch (error) {
          const rejected = error instanceof ErosAdapterError &&
            (['eros_request_invalid', 'eros_fallback_response'].includes(error.code) || [400, 401, 403, 404, 422].includes(error.status));
          if (claim?.kind === 'reserved' && (!dispatched || rejected))
            await settlePoints(prisma, userId, clientMessageId, { releaseToken: claim.token });
          // A timeout after dispatch may have produced a response. Reconcile from
          // Eros history instead of refunding an unconfirmed outcome.
          throw error;
        }
        return result;
      } finally { await releaseBudget(); }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw mapErosError(error);
    }
  }
}

@Controller('age-assurance')
export class AgeAssuranceController {
  @Get('state')
  async state(@Headers() headers: Record<string, string | undefined>) {
    const userId = authenticatedUser(headers);
    const ageAssurance = await loadGpointAgeAssurance(prisma, userId);
    return withOptionalCreatorPolicyNotice(userId, ageAssurance, creatorServiceNotice);
  }

  @Post('policy-acceptance')
  async policyAcceptance(@Headers() headers: Record<string, string | undefined>, @Body() body: Parameters<typeof acceptCreatorServiceNotice>[1]) {
    return acceptCreatorServiceNotice(authenticatedUser(headers), body);
  }

  @Post('self-attest')
  async selfAttest(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: { confirmed18Plus?: unknown },
  ) {
    const userId = authenticatedUser(headers);
    if (body?.confirmed18Plus !== true) throw new BadRequestException({ code: 'explicit_age_confirmation_required' });
    const ageAssurance = await recordGpointSelfAttestation(prisma, userId, body.confirmed18Plus);
    return withOptionalCreatorPolicyNotice(userId, ageAssurance, creatorServiceNotice);
  }
}
