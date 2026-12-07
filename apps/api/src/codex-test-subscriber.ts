import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { erosIdentityFor, type ErosEngineClient, type ErosMemoryScope } from './eros-adapter.js';
import { parseCodexOwnerUserIds } from './codex-chat-auth.js';
import { ownsHiddenDraftTestPersona } from './codex-test-persona.js';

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
