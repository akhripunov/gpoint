import { BadRequestException, HttpException, UnauthorizedException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { parseCodexOwnerUserIds, parseCodexTestCreatorIds } from './codex-chat-auth.js';
import { ErosAdapterError, parseErosGenomeCard } from './eros-adapter.js';
import { enqueueErosGenomeProvisioning } from './eros-genome-provisioning.js';
import { FixedWindowRateLimiter } from './rate-limit.js';

const createLimiter = new FixedWindowRateLimiter(5, 60_000);
export type TestPersonaInput = { displayName?: unknown; slug?: unknown; card?: unknown };

/** Only an explicitly allowlisted administrator may create a hidden, native Genome. */
export async function createCodexTestPersona(db: PrismaClient, ownerUserId: string, body: TestPersonaInput, options: { managementGrant?: boolean } = {}) {
  if (!parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS).has(ownerUserId) ||
      (!options.managementGrant && !await db.userRole.findUnique({ where: { userId_role: { userId: ownerUserId, role: 'ADMIN' } } }))) throw new UnauthorizedException('test persona owner required');
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
  const testSlug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  if (!displayName || displayName.length > 160 || !/^eros-test-[a-z0-9](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(testSlug)) throw new BadRequestException('test persona requires a name and an eros-test-* slug');
  let card;
  try { card = parseErosGenomeCard(body.card); } catch (error) { if (error instanceof ErosAdapterError) throw new BadRequestException(error.code); throw error; }
  if (card.data.name !== displayName) throw new BadRequestException('test persona name must match its Genome');
  if (!createLimiter.allow(ownerUserId)) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
  if (await db.creator.findUnique({ where: { slug: testSlug }, select: { id: true } })) throw new BadRequestException('test persona slug already used');
  return db.$transaction(async tx => {
    const creator = await tx.creator.create({ data: { displayName, slug: testSlug, profile: { create: { status: 'DRAFT', isTestPersona: true, personaGenomeJson: JSON.stringify(card) } }, owners: { create: { userId: ownerUserId } } }, select: { id: true, displayName: true, slug: true, profile: { select: { status: true, isTestPersona: true } } } });
    await enqueueErosGenomeProvisioning(tx, creator.id, true);
    return creator;
  });
}

export async function listCodexTestPersonas(db: Pick<PrismaClient, 'creator'>, ownerUserId: string) {
  if (!parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS).has(ownerUserId)) throw new UnauthorizedException();
  return db.creator.findMany({
    where: { profile: { status: 'DRAFT', isTestPersona: true }, owners: { some: { userId: ownerUserId } } },
    select: { id: true, displayName: true, slug: true, profile: { select: { status: true, isTestPersona: true, erosGenomeId: true, personaGenomeJson: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

export async function ownsHiddenDraftTestPersona(db: Pick<PrismaClient, 'creator'>, ownerUserId: string, creatorId: string): Promise<boolean> {
  return Boolean(await db.creator.findFirst({ where: { id: creatorId, profile: { status: 'DRAFT', isTestPersona: true }, owners: { some: { userId: ownerUserId } } }, select: { id: true } }));
}

/** Existing ordinary chat grants never gain test-management authority. */
export async function isCodexTestManagementAllowed(db: Pick<PrismaClient, 'creator'>, userId: string, creatorId: string): Promise<boolean> {
  if (!parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS).has(userId) ||
      !parseCodexTestCreatorIds(process.env.GPOINT_CODEX_TEST_CREATOR_IDS).has(creatorId)) return false;
  return Boolean(await db.creator.findFirst({ where: { id: creatorId, profile: { status: 'DRAFT', isTestPersona: true }, owners: { some: { userId } } }, select: { id: true } }));
}
