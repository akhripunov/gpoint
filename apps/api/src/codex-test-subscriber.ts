import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { confirmedErosGhost, ErosGhostedError, erosIdentityFor, type ErosEngineClient, type ErosMemoryScope } from './eros-adapter.js';
import { parseCodexOwnerUserIds } from './codex-chat-auth.js';
import { ownsHiddenDraftTestPersona } from './codex-test-persona.js';
import { contentTrait, noPublicationTrait, refersToPreviousAwareness, retrieveContentAwareness } from './content-awareness.js';

const SUBSCRIBER_SLOTS = ['A', 'B'] as const;
export type CodexTestSubscriberSlot = typeof SUBSCRIBER_SLOTS[number];
type SubscriberStore = Pick<PrismaClient, 'creator' | 'codexTestSubscriber'>;
type TestSubscriber = {
  id: string;
  ownerUserId: string;
  creatorId: string;
  slot: string;
  instanceId: string | null;
  creator: { profile: { erosGenomeId: string | null } | null };
};
type ErosTestClient = Pick<ErosEngineClient, 'startSession' | 'sendMessage' | 'sessions' | 'history'>;

const ME124_SLOT = 'ME124_CONTENT_AWARENESS';
const ME124_EVENT = 'ME124_CONTENT_AWARENESS_DIALOGUE';

/** Private, task-scoped preview of the published creator using a separate
 * synthetic subscriber. Existing A/B and ordinary owner conversations stay isolated.
 */
export async function sendMe124ContentAwarenessPreview(db: PrismaClient, eros: ErosTestClient,
  ownerUserId: string, creatorId: string, clientMessageId: string, text: string) {
  if (!parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS).has(ownerUserId)) throw new UnauthorizedException();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId) || !text.trim() || text.length > 4000) {
    throw new BadRequestException({ code: 'invalid_message' });
  }
  const creator = await db.creator.findFirst({ where: { id: creatorId, slug: 'kristina',
    profile: { status: 'APPROVED', isTestPersona: false }, owners: { some: { userId: ownerUserId, role: 'OWNER' } } },
    select: { profile: { select: { erosGenomeId: true } } } });
  const genomeId = creator?.profile?.erosGenomeId;
  if (!genomeId) throw new UnauthorizedException();
  // Count every attempted turn, including failures and ambiguous outcomes.
  const event = await db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319216)`;
    // A completed OWNER reset starts a new, separately approved acceptance run.
    // Without one, retain the original global limit.
    const reset = await tx.productEvent.findFirst({ where: { eventType: 'OWNER_TEST_RELATIONSHIP_RESET_DONE',
      userId: ownerUserId, creatorId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const count = await tx.productEvent.count({ where: { eventType: ME124_EVENT,
      ...(reset ? { userId: ownerUserId, creatorId, createdAt: { gte: reset.createdAt } } : {}) } });
    const duplicate = await tx.productEvent.findFirst({ where: { eventType: ME124_EVENT, entityId: clientMessageId } });
    if (duplicate) {
      const state = duplicate.metadataJson as { state?: string } | null;
      if (duplicate.userId !== ownerUserId || duplicate.creatorId !== creatorId)
        throw new BadRequestException({ code: 'ME124_PREVIEW_LIMIT_OR_DUPLICATE' });
      // An uncertain send can only be reconciled by reading an exact terminal ghost.
      if (state?.state === 'FAILED_OR_UNKNOWN' || state?.state === 'GHOSTED')
        return { id: duplicate.id, recoverGhost: true as const };
      if (state?.state !== 'FAILED_BEFORE_DISPATCH')
        throw new BadRequestException({ code: 'ME124_PREVIEW_LIMIT_OR_DUPLICATE' });
      await tx.productEvent.update({ where: { id: duplicate.id }, data: { metadataJson: { state: 'RESERVED' } } });
      return { id: duplicate.id };
    }
    if (count >= 20) throw new BadRequestException({ code: 'ME124_PREVIEW_LIMIT_OR_DUPLICATE' });
    return tx.productEvent.create({ data: { eventType: ME124_EVENT, entityId: clientMessageId, creatorId, userId: ownerUserId,
      metadataJson: { state: 'RESERVED' } }, select: { id: true } });
  });
  if ('recoverGhost' in event) {
    const subscriber = await db.codexTestSubscriber.findUnique({ where: {
      ownerUserId_creatorId_slot: { ownerUserId, creatorId, slot: ME124_SLOT } }, select: { id: true, instanceId: true } });
    if (!subscriber?.instanceId) throw new BadRequestException({ code: 'ME124_PREVIEW_LIMIT_OR_DUPLICATE' });
    const identity = erosIdentityFor({ userId: subscriber.id, creatorId, testPersona: true });
    const sessions = (await eros.sessions(identity.userId)).filter(s => s.instanceId === subscriber.instanceId && s.channel === 'text');
    if (!sessions.length || sessions.length > 20) throw new BadRequestException({ code: 'eros_turn_unconfirmed' });
    const matches = [];
    for (const session of sessions) {
      if (await confirmedErosGhost(eros, identity.userId, session.sessionId, clientMessageId)) matches.push(session.sessionId);
    }
    if (matches.length !== 1) throw new BadRequestException({ code: 'eros_turn_unconfirmed' });
    await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(684319216)`;
      const current = await tx.productEvent.findFirst({ where: { id: event.id, userId: ownerUserId, creatorId,
        eventType: ME124_EVENT, entityId: clientMessageId } });
      const state = (current?.metadataJson as { state?: string } | null)?.state;
      if (state !== 'FAILED_OR_UNKNOWN' && state !== 'GHOSTED') throw new BadRequestException({ code: 'eros_turn_unconfirmed' });
      await tx.productEvent.update({ where: { id: event.id }, data: { metadataJson: { state: 'GHOSTED' } } });
    });
    return { status: 'ghosted' as const, clientMessageId };
  }
  let dispatched = false;
  let activeSession: { userId: string; sessionId: string } | undefined;
  try {
    const subscriber = await db.codexTestSubscriber.upsert({
      where: { ownerUserId_creatorId_slot: { ownerUserId, creatorId, slot: ME124_SLOT } },
      create: { ownerUserId, creatorId, slot: ME124_SLOT }, update: {}, select: { id: true, instanceId: true },
    });
    const identity = erosIdentityFor({ userId: subscriber.id, creatorId, testPersona: true });
    // Session creation can have external effects. Fence before calling Eros.
    await db.productEvent.update({ where: { id: event.id }, data: { metadataJson: { state: 'DISPATCHED' } } });
    dispatched = true;
    const session = await eros.startSession(identity.userId, genomeId, subscriber.instanceId ?? undefined);
    if (subscriber.instanceId && subscriber.instanceId !== session.instanceId) throw new BadRequestException({ code: 'eros_relationship_mismatch' });
    if (!subscriber.instanceId) {
      const saved = await db.codexTestSubscriber.updateMany({ where: { id: subscriber.id, ownerUserId, creatorId, instanceId: null }, data: { instanceId: session.instanceId } });
      if (!saved.count) throw new BadRequestException({ code: 'eros_test_subscriber_instance_conflict' });
    }
    activeSession = { userId: identity.userId, sessionId: session.sessionId };
    const previous = await db.contentAwarenessConversation.findUnique({ where: { userId_creatorId: { userId: identity.userId, creatorId } } });
    const context = await retrieveContentAwareness(db, { creatorId, text, previousPostId: refersToPreviousAwareness(text) ? previous?.postId : undefined });
    if (previous && context[0]?.postId !== previous.postId) {
      await db.contentAwarenessConversation.deleteMany({ where: { userId: identity.userId, creatorId, postId: previous.postId } });
    }
    const trait = contentTrait(context) ?? noPublicationTrait(text, context);
    const response = await eros.sendMessage(identity.userId, session.sessionId, clientMessageId, text,
      { creatorId: identity.creatorId, instanceId: session.instanceId }, { worldEnrollment: false, ...(trait ? { contentTrait: trait } : {}) });
    if (context.length) await db.contentAwarenessConversation.upsert({ where: { userId_creatorId: { userId: identity.userId, creatorId } },
      create: { userId: identity.userId, creatorId, postId: context[0].postId }, update: { postId: context[0].postId } });
    await db.productEvent.update({ where: { id: event.id }, data: { metadataJson: { state: 'COMPLETED',
      searchPostIds: context.map(item => item.postId), contentTraitInjected: response.contentTraitInjected === true } } });
    return { response: { id: response.id, text: response.text }, searchPostIds: context.map(item => item.postId), contentTraitInjected: response.contentTraitInjected === true };
  } catch (error) {
    let terminalGhost = false;
    if (error instanceof ErosGhostedError && activeSession) {
      try { terminalGhost = await confirmedErosGhost(eros, activeSession.userId, activeSession.sessionId, clientMessageId); }
      catch { /* Preserve an uncertain state when history cannot be verified. */ }
    }
    if (terminalGhost) {
      await db.productEvent.update({ where: { id: event.id }, data: { metadataJson: { state: 'GHOSTED' } } });
      return { status: 'ghosted' as const, clientMessageId };
    }
    await db.productEvent.update({ where: { id: event.id }, data: { metadataJson: { state: dispatched ? 'FAILED_OR_UNKNOWN' : 'FAILED_BEFORE_DISPATCH' } } });
    throw error;
  }
}

async function requireOwnedTestPersona(db: Pick<PrismaClient, 'creator'>, ownerUserId: string, creatorId: string) {
  if (!parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS).has(ownerUserId) ||
      !await ownsHiddenDraftTestPersona(db, ownerUserId, creatorId)) throw new UnauthorizedException();
}

/** Create or return the two durable synthetic subscribers under the existing OWNER test-persona grant. */
export async function ensureCodexTestSubscribers(db: SubscriberStore, ownerUserId: string, creatorId: string) {
  await requireOwnedTestPersona(db, ownerUserId, creatorId);
  const subscribers = [];
  for (const slot of SUBSCRIBER_SLOTS) {
    subscribers.push(await db.codexTestSubscriber.upsert({
      where: { ownerUserId_creatorId_slot: { ownerUserId, creatorId, slot } },
      create: { ownerUserId, creatorId, slot },
      update: {},
      select: { id: true, slot: true, instanceId: true },
    }));
  }
  return subscribers;
}

async function loadOwnedSubscriber(db: SubscriberStore, ownerUserId: string, creatorId: string, subscriberId: string): Promise<TestSubscriber> {
  if (!parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS).has(ownerUserId)) throw new UnauthorizedException();
  const subscriber = await db.codexTestSubscriber.findFirst({
    where: {
      id: subscriberId,
      ownerUserId,
      creatorId,
      creator: { is: {
        profile: { is: { status: 'DRAFT', isTestPersona: true } },
        owners: { some: { userId: ownerUserId } },
      } },
    },
    select: { id: true, ownerUserId: true, creatorId: true, slot: true, instanceId: true, creator: { select: { profile: { select: { erosGenomeId: true } } } } },
  });
  if (!subscriber || !['A', 'B'].includes(subscriber.slot)) throw new UnauthorizedException();
  return subscriber as TestSubscriber;
}

/** Start/resume a hidden-test subscriber session, optionally forcing a fresh session on its existing Eros instance. */
export async function startCodexTestSubscriberSession(
  db: SubscriberStore,
  eros: ErosTestClient,
  ownerUserId: string,
  creatorId: string,
  subscriberId: string,
  forceNew = false,
) {
  const subscriber = await loadOwnedSubscriber(db, ownerUserId, creatorId, subscriberId);
  const genomeId = subscriber.creator.profile?.erosGenomeId;
  if (!genomeId) throw new BadRequestException({ code: 'eros_persona_not_provisioned' });
  const identity = erosIdentityFor({ userId: subscriber.id, creatorId, testPersona: true });
  const session = await eros.startSession(identity.userId, genomeId, subscriber.instanceId ?? undefined,
    subscriber.instanceId && forceNew ? { forceNew: true } : undefined);
  if (subscriber.instanceId && session.instanceId !== subscriber.instanceId) throw new BadRequestException({ code: 'eros_relationship_mismatch' });
  if (!subscriber.instanceId) {
    const saved = await db.codexTestSubscriber.updateMany({
      where: { id: subscriber.id, ownerUserId, creatorId, instanceId: null },
      data: { instanceId: session.instanceId },
    });
    if (!saved.count) throw new BadRequestException({ code: 'eros_test_subscriber_instance_conflict' });
  }
  return {
    subscriberId: subscriber.id,
    slot: subscriber.slot as CodexTestSubscriberSlot,
    erosUserId: identity.userId,
    genomeId,
    instanceId: session.instanceId,
    sessionId: session.sessionId,
    isNew: forceNew || !subscriber.instanceId,
  };
}

export async function sendCodexTestSubscriberMessage(
  db: SubscriberStore,
  eros: ErosTestClient,
  ownerUserId: string,
  creatorId: string,
  subscriberId: string,
  clientMessageId: string,
  text: string,
  memoryScope?: ErosMemoryScope,
) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId) || !text.trim() || text.length > 4_000) {
    throw new BadRequestException({ code: 'invalid_message' });
  }
  const session = await startCodexTestSubscriberSession(db, eros, ownerUserId, creatorId, subscriberId);
  const identity = erosIdentityFor({ userId: session.subscriberId, creatorId, testPersona: true });
  const response = await eros.sendMessage(session.erosUserId, session.sessionId, clientMessageId, text, {
    creatorId: identity.creatorId,
    instanceId: session.instanceId,
  }, memoryScope === undefined ? undefined : { memoryScope });
  return { ...session, response };
}

export async function readCodexTestSubscriberHistory(
  db: SubscriberStore,
  eros: ErosTestClient,
  ownerUserId: string,
  creatorId: string,
  subscriberId: string,
  limit = 50,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new BadRequestException({ code: 'invalid_limit' });
  const subscriber = await loadOwnedSubscriber(db, ownerUserId, creatorId, subscriberId);
  if (!subscriber.instanceId) return { subscriberId, slot: subscriber.slot, erosUserId: erosIdentityFor({ userId: subscriber.id, creatorId, testPersona: true }).userId, instanceId: null, sessionId: null, items: [] };
  const identity = erosIdentityFor({ userId: subscriber.id, creatorId, testPersona: true });
  const sessions = (await eros.sessions(identity.userId))
    .filter((item) => item.channel === 'text' && item.instanceId === subscriber.instanceId)
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
  const current = sessions[0];
  if (!current) return { subscriberId, slot: subscriber.slot, erosUserId: identity.userId, instanceId: subscriber.instanceId, sessionId: null, items: [] };
  const history = await eros.history(identity.userId, current.sessionId, limit);
  return {
    subscriberId,
    slot: subscriber.slot,
    erosUserId: identity.userId,
    instanceId: subscriber.instanceId,
    sessionId: current.sessionId,
    items: history.messages.map((message) => ({ id: message.id, role: message.role, text: message.content, occurredAt: message.sent_at, ...(message.reaction ? { reaction: { emoji: message.reaction.emoji, reactedAt: message.reaction.reacted_at } } : {}) })),
  };
}
