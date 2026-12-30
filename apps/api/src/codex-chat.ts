import { randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, Headers, HttpException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ErosAdapterError, createErosEngineClient, erosIdentityFor, isErosMemoryScope, isGpointOwnedChatIdentity, isGpointOwnedErosMode } from './eros-adapter.js';
import { hashCodexCredential, isCodexOwnerAllowed, isCodexRefreshOwnerCurrent, parseCodexOwnerUserIds, parseCodexTestCreatorIds, parseCodexTrustedProxyIps, resolveCodexDeviceStartRateKey, resolveCodexMessageSession, resolveCodexTestPersonaManagementSession, validateTelegramCodexApproval, validTelegramWebhookSecret, CODEX_ACCESS_TTL_MS, CODEX_DEVICE_TTL_MS, CODEX_REFRESH_TTL_MS } from './codex-chat-auth.js';
import { isGpointMessageAgeEligible, loadGpointChatState } from './gpoint-chat-store.js';
import { isOwnerTestResetPair } from './owner-test-relationship-reset.js';
import { FixedWindowRateLimiter } from './rate-limit.js';
import { createCodexTestPersona, isCodexTestManagementAllowed, listCodexTestPersonas, ownsHiddenDraftTestPersona, type TestPersonaInput } from './codex-test-persona.js';
import { ensureCodexTestSubscribers, readCodexTestSubscriberHistory, sendCodexTestSubscriberMessage, startCodexTestSubscriberSession, sendMe124ContentAwarenessPreview } from './codex-test-subscriber.js';

const prisma = new PrismaClient();
const approvalLimiter = new FixedWindowRateLimiter(20, 60_000);
const testPersonaSessionLimiter = new FixedWindowRateLimiter(10, 60_000);
const ownerIds = () => parseCodexOwnerUserIds(process.env.GPOINT_CODEX_OWNER_USER_IDS);
const secret = () => randomBytes(32).toString('base64url');
const challenge = () => randomBytes(32).toString('base64url');
function bearer(body: unknown, field: 'deviceCode' | 'refreshToken') {
  if (!body || typeof body !== 'object' || typeof (body as Record<string, unknown>)[field] !== 'string' || ((body as Record<string, string>)[field]).length < 32 || ((body as Record<string, string>)[field]).length > 256) throw new BadRequestException({ code: 'invalid_codex_authorization' });
  return (body as Record<string, string>)[field];
}

type CodexErosMappingStore = Pick<PrismaClient, 'erosRelationshipMapping'>;

export async function hasExistingErosCodexConversation(
  userId: string,
  creatorId: string,
  db: CodexErosMappingStore,
  eros: NonNullable<ReturnType<typeof createErosEngineClient>>,
): Promise<boolean> {
  const mapping = await db.erosRelationshipMapping.findUnique({
    where: { userId_creatorId: { userId, creatorId } },
    select: { instanceId: true },
  });
  if (!mapping) return false;
  const identity = erosIdentityFor({ userId, creatorId });
  const sessions = await eros.sessions(identity.userId);
  const matching = sessions
    .filter((session) => session.channel === 'text' && session.instanceId === mapping.instanceId)
    .sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
  for (const session of matching) {
    const history = await eros.history(identity.userId, session.sessionId, 1);
    if (history.messages.length > 0) return true;
  }
  return false;
}

export async function approveCodexDeviceWithTelegram(
  headers: Record<string, string | undefined>,
  body: { payload?: unknown; confirmation?: unknown; chat?: { id?: number | string; type?: string }; from?: { id?: number | string } },
  db: PrismaClient = prisma,
) {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!validTelegramWebhookSecret(headers['x-telegram-webhook-secret'], expected)) throw new UnauthorizedException();
  const proof = validateTelegramCodexApproval(body);
  if (!proof) throw new UnauthorizedException();
  const { payload, telegramUserId: senderId } = proof;
  if (!approvalLimiter.allow(`codex-telegram-approve:${senderId}`)) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
  const user = await db.user.findUnique({ where: { telegramUserId: BigInt(senderId) }, select: { id: true } });
  if (!user || !isCodexOwnerAllowed(user.id, ownerIds())) throw new UnauthorizedException();
  const authorization = await db.codexDeviceAuthorization.findFirst({ where: { telegramChallengeHash: hashCodexCredential(payload), expiresAt: { gt: new Date() }, userId: null, consumedAt: null }, select: { id: true, creatorId: true, purpose: true } });
  if (!authorization) throw new UnauthorizedException();
  if (authorization.purpose === 'OWNER_RELATIONSHIP_RESET') {
    if (body.confirmation === 'OWNER_RELATIONSHIP_RESET_PREVIEW' && authorization.creatorId &&
        isOwnerTestResetPair({ ownerUserId: user.id, creatorId: authorization.creatorId }, process.env.GPOINT_OWNER_TEST_RESET_PAIRS)) {
      const bound = await db.codexDeviceAuthorization.findFirst({ where: { id: authorization.id,
        sourceHash: hashCodexCredential('owner-reset:' + user.id), purpose: 'OWNER_RELATIONSHIP_RESET',
        userId: null, consumedAt: null, expiresAt: { gt: new Date() } }, select: { creator: { select: { displayName: true } } } });
      if (!bound?.creator) throw new UnauthorizedException();
      return { approved: false, creatorName: bound.creator.displayName };
    }
    if (body.confirmation !== 'OWNER_RELATIONSHIP_RESET' || !authorization.creatorId ||
        !isOwnerTestResetPair({ ownerUserId: user.id, creatorId: authorization.creatorId }, process.env.GPOINT_OWNER_TEST_RESET_PAIRS)) throw new UnauthorizedException();
    const updated = await db.codexDeviceAuthorization.updateMany({
      where: { id: authorization.id, purpose: 'OWNER_RELATIONSHIP_RESET', creatorId: authorization.creatorId,
        sourceHash: hashCodexCredential('owner-reset:' + user.id), telegramChallengeHash: hashCodexCredential(payload),
        expiresAt: { gt: new Date() }, userId: null, consumedAt: null },
      data: { userId: user.id },
    });
    if (!updated.count) throw new UnauthorizedException();
    return { approved: true };
  }
  if (body.confirmation !== undefined) throw new UnauthorizedException();
  if (authorization.purpose === 'TEST_PERSONA_MANAGEMENT') {
    if (authorization.creatorId !== null) throw new UnauthorizedException();
    const updated = await db.codexDeviceAuthorization.updateMany({
      where: { id: authorization.id, purpose: 'TEST_PERSONA_MANAGEMENT', creatorId: null, telegramChallengeHash: hashCodexCredential(payload), expiresAt: { gt: new Date() }, userId: null, consumedAt: null },
      data: { userId: user.id },
    });
    if (!updated.count) throw new UnauthorizedException();
    return { approved: true };
  }
  if (authorization.purpose !== 'CONVERSATION' || !authorization.creatorId) throw new UnauthorizedException();
  const creator = await db.creator.findFirst({ where: { id: authorization.creatorId, owners: { some: { userId: user.id } }, OR: [{ profile: { status: 'APPROVED', isTestPersona: false } }, { profile: { status: 'DRAFT', isTestPersona: true } }] }, select: { id: true, profile: { select: { isTestPersona: true } } } });
  if (!creator) throw new UnauthorizedException();
  if (creator.profile?.isTestPersona && !parseCodexTestCreatorIds(process.env.GPOINT_CODEX_TEST_CREATOR_IDS).has(creator.id)) throw new UnauthorizedException();
  if (!isGpointOwnedErosMode() || !isGpointOwnedChatIdentity(user.id, creator.id)) throw new UnauthorizedException();
  if (!isGpointMessageAgeEligible(await loadGpointChatState(db, user.id))) throw new UnauthorizedException();
  const eros = createErosEngineClient();
  if (!eros) throw new HttpException({ code: 'EROS_UNAVAILABLE' }, 503);
  let hasHistory: boolean;
  try {
    hasHistory = creator.profile?.isTestPersona === true ? false : await hasExistingErosCodexConversation(user.id, creator.id, db, eros);
  } catch (error) {
    if (error instanceof ErosAdapterError) throw new HttpException({ code: 'EROS_UNAVAILABLE' }, 503);
    throw error;
  }
  if (!hasHistory && !creator.profile?.isTestPersona) throw new UnauthorizedException();

  const now = new Date();
  const updated = await db.codexDeviceAuthorization.updateMany({
    where: { id: authorization.id, telegramChallengeHash: hashCodexCredential(payload), expiresAt: { gt: now }, userId: null, consumedAt: null },
    data: { userId: user.id },
  });
  if (!updated.count) throw new UnauthorizedException();
  return { approved: true };
}

@Controller('auth/codex')
export class CodexChatController {
  @Post('connection/:creatorId/content-awareness-preview') async contentAwarenessPreview(
    @Param('creatorId') creatorId: string, @Headers() headers: Record<string, string | undefined>,
    @Body() body: { clientMessageId?: unknown; text?: unknown },
  ) {
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const scoped = await resolveCodexMessageSession(token, creatorId, 'send', {
      now: Date.now, ownerUserIds: ownerIds(),
      findByAccessTokenHash: async hash => {
        const row = await prisma.codexChatConnection.findUnique({ where: { accessTokenHash: hash } });
        return row ? { id: row.id, userId: row.userId, creatorId: row.creatorId, accessTokenHash: row.accessTokenHash, accessExpiresAt: row.accessExpiresAt, revokedAt: row.revokedAt } : null;
      },
      isCurrentCreatorOwner: async (userId, id) => Boolean(await prisma.creatorOwner.findFirst({ where: { userId, creatorId: id, role: 'OWNER' }, select: { creatorId: true } })),
    });
    if (!scoped) throw new UnauthorizedException();
    if (typeof body?.text !== 'string' || typeof body.clientMessageId !== 'string') throw new BadRequestException({ code: 'invalid_message' });
    if (!isGpointMessageAgeEligible(await loadGpointChatState(prisma, scoped.userId))) throw new UnauthorizedException();
    return sendMe124ContentAwarenessPreview(prisma, this.testPersonaEros(), scoped.userId, creatorId, body.clientMessageId, body.text);
  }

  private async testPersonaManagementOwner(headers: Record<string, string | undefined>) {
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) throw new UnauthorizedException();
    const grant = await prisma.codexTestPersonaGrant.findUnique({ where: { accessTokenHash: hashCodexCredential(token) } });
    if (!grant || grant.revokedAt || grant.accessExpiresAt <= new Date() || !isCodexOwnerAllowed(grant.userId, ownerIds())) throw new UnauthorizedException();
    return grant.userId;
  }

  // A conversation grant can request a challenge, never approve or perform a reset.
  @Post('connection/:creatorId/owner-reset/start') async startOwnerReset(
    @Param('creatorId') creatorId: string, @Headers() headers: Record<string, string | undefined>,
  ) {
    const scoped = await resolveCodexMessageSession(headers.authorization?.replace(/^Bearer\s+/i, ''), creatorId, 'send', {
      now: Date.now, ownerUserIds: ownerIds(),
      findByAccessTokenHash: async hash => {
        const row = await prisma.codexChatConnection.findUnique({ where: { accessTokenHash: hash } });
        return row ? { id: row.id, userId: row.userId, creatorId: row.creatorId, accessTokenHash: row.accessTokenHash, accessExpiresAt: row.accessExpiresAt, revokedAt: row.revokedAt } : null;
      },
      isCurrentCreatorOwner: async (userId, id) => Boolean(await prisma.creatorOwner.findFirst({ where: { userId, creatorId: id, role: 'OWNER' }, select: { creatorId: true } })),
    });
    if (!scoped || !isOwnerTestResetPair({ ownerUserId: scoped.userId, creatorId }, process.env.GPOINT_OWNER_TEST_RESET_PAIRS)) throw new UnauthorizedException();
    const botUsername = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '');
    if (!botUsername || !/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) throw new HttpException({ code: 'CODEX_AUTH_NOT_CONFIGURED' }, 503);
    const id = randomUUID();
    const telegramChallenge = challenge();
    const sourceHash = hashCodexCredential('owner-reset:' + scoped.userId);
    const now = Date.now();
    const created = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sourceHash}, 0))`;
      if (await tx.codexDeviceAuthorization.count({ where: { sourceHash, createdAt: { gte: new Date(now - 60_000) } } }) >= 10) return false;
      await tx.codexDeviceAuthorization.create({ data: { id, deviceCodeHash: hashCodexCredential(secret()),
        telegramChallengeHash: hashCodexCredential(telegramChallenge), creatorId, purpose: 'OWNER_RELATIONSHIP_RESET',
        sourceHash, expiresAt: new Date(now + CODEX_DEVICE_TTL_MS) } });
      return true;
    });
    if (!created) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    return { requestId: id, telegramLink: `https://t.me/${botUsername}?start=codexreset_${telegramChallenge}`,
      expiresIn: Math.floor(CODEX_DEVICE_TTL_MS / 1000), scope: 'OWNER_RELATIONSHIP_RESET' };
  }

  @Post('device/start') async start(@Req() request: { ip?: string; headers?: Record<string, string | string[] | undefined> }, @Body() body: { creatorSlug?: unknown; testPersona?: unknown }) {
    const sourceIp = resolveCodexDeviceStartRateKey({ peerIp: request.ip, forwardedFor: typeof request.headers?.['x-forwarded-for'] === 'string' ? request.headers['x-forwarded-for'] as string : undefined }, { production: process.env.NODE_ENV === 'production', trustedProxyIps: parseCodexTrustedProxyIps(process.env.GPOINT_CODEX_DEVICE_START_TRUSTED_PROXY_IPS) });
    if (!sourceIp) throw new HttpException({ code: 'CODEX_AUTH_NOT_CONFIGURED' }, 503);
    const now = Date.now();
    const sourceHash = hashCodexCredential(sourceIp);
    await prisma.$executeRaw`DELETE FROM "CodexDeviceAuthorization" WHERE "id" IN (SELECT "id" FROM "CodexDeviceAuthorization" WHERE "expiresAt" <= ${new Date(now)} OR ("consumedAt" IS NOT NULL AND "createdAt" <= ${new Date(now - 24 * 60 * 60_000)}) ORDER BY "createdAt" ASC LIMIT 100)`;
    if (typeof body?.creatorSlug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(body.creatorSlug)) throw new BadRequestException({ code: 'invalid_codex_authorization' });
    const testPersona = body.testPersona === true;
    const creator = await prisma.creator.findFirst({ where: { slug: body.creatorSlug, profile: testPersona ? { status: 'DRAFT', isTestPersona: true } : { status: 'APPROVED', isTestPersona: false } }, select: { id: true } });
    if (testPersona && (!creator || !parseCodexTestCreatorIds(process.env.GPOINT_CODEX_TEST_CREATOR_IDS).has(creator.id))) throw new UnauthorizedException();
    const botUsername = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '');
    if (!creator || !botUsername || !/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) throw new UnauthorizedException();
    const deviceCode = secret();
    const telegramChallenge = challenge();
    const deviceCodeHash = hashCodexCredential(deviceCode);
    const telegramChallengeHash = hashCodexCredential(telegramChallenge);
    const created = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sourceHash}, 0))`;
      const recentStarts = await tx.codexDeviceAuthorization.count({ where: { sourceHash, createdAt: { gte: new Date(now - 60_000) } } });
      if (recentStarts >= 10) return false;
      await tx.codexDeviceAuthorization.create({ data: { deviceCodeHash, telegramChallengeHash, creatorId: creator.id, sourceHash, expiresAt: new Date(now + CODEX_DEVICE_TTL_MS) } });
      return true;
    });
    if (!created) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    return { deviceCode, telegramLink: `https://t.me/${botUsername}?start=codex_${telegramChallenge}`, expiresIn: Math.floor(CODEX_DEVICE_TTL_MS / 1000) };
  }

  @Post('test-personas/device/start') async startTestPersonaManagement(@Req() request: { ip?: string; headers?: Record<string, string | string[] | undefined> }) {
    const sourceIp = resolveCodexDeviceStartRateKey({ peerIp: request.ip, forwardedFor: typeof request.headers?.['x-forwarded-for'] === 'string' ? request.headers['x-forwarded-for'] as string : undefined }, { production: process.env.NODE_ENV === 'production', trustedProxyIps: parseCodexTrustedProxyIps(process.env.GPOINT_CODEX_DEVICE_START_TRUSTED_PROXY_IPS) });
    if (!sourceIp) throw new HttpException({ code: 'CODEX_AUTH_NOT_CONFIGURED' }, 503);
    const botUsername = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '');
    if (!botUsername || !/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) throw new HttpException({ code: 'CODEX_AUTH_NOT_CONFIGURED' }, 503);
    const now = Date.now();
    const sourceHash = hashCodexCredential(sourceIp);
    const deviceCode = secret();
    const telegramChallenge = challenge();
    const created = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sourceHash}, 0))`;
      const recentStarts = await tx.codexDeviceAuthorization.count({ where: { sourceHash, createdAt: { gte: new Date(now - 60_000) } } });
      if (recentStarts >= 10) return false;
      await tx.codexDeviceAuthorization.create({ data: { deviceCodeHash: hashCodexCredential(deviceCode), telegramChallengeHash: hashCodexCredential(telegramChallenge), creatorId: null, purpose: 'TEST_PERSONA_MANAGEMENT', sourceHash, expiresAt: new Date(now + CODEX_DEVICE_TTL_MS) } });
      return true;
    });
    if (!created) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    return { deviceCode, telegramLink: `https://t.me/${botUsername}?start=codex_${telegramChallenge}`, expiresIn: Math.floor(CODEX_DEVICE_TTL_MS / 1000), scope: 'TEST_PERSONA_MANAGEMENT' as const };
  }

  @Post('telegram/codex-approve') async telegramApprove(@Headers() headers: Record<string, string | undefined>, @Body() body: { payload?: unknown; confirmation?: unknown; chat?: { id?: number | string; type?: string }; from?: { id?: number | string } }) {
    return approveCodexDeviceWithTelegram(headers, body);
  }

  @Post('device/exchange') async exchange(@Body() body: unknown) {
    const deviceCode = bearer(body, 'deviceCode');
    const now = new Date();
    const authorization = await prisma.codexDeviceAuthorization.findFirst({ where: { deviceCodeHash: hashCodexCredential(deviceCode), expiresAt: { gt: now }, consumedAt: null } });
    if (!authorization) return { status: 'expired' as const };
    if (!authorization.userId) return { status: 'pending' as const };
    if (!isCodexOwnerAllowed(authorization.userId, ownerIds())) return { status: 'expired' as const };
    if (authorization.purpose === 'TEST_PERSONA_MANAGEMENT') {
      if (authorization.creatorId !== null) return { status: 'expired' as const };
      const accessToken = secret();
      const refreshToken = secret();
      const accessExpiresAt = new Date(Date.now() + CODEX_ACCESS_TTL_MS);
      const refreshExpiresAt = new Date(Date.now() + CODEX_REFRESH_TTL_MS);
      const result = await prisma.$transaction(async tx => {
        const consumed = await tx.codexDeviceAuthorization.updateMany({ where: { id: authorization.id, purpose: 'TEST_PERSONA_MANAGEMENT', creatorId: null, userId: authorization.userId, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
        if (!consumed.count) return false;
        await tx.codexTestPersonaGrant.create({ data: { userId: authorization.userId!, accessTokenHash: hashCodexCredential(accessToken), refreshTokenHash: hashCodexCredential(refreshToken), accessExpiresAt, refreshExpiresAt } });
        return true;
      });
      if (!result) return { status: 'expired' as const };
      return { status: 'connected' as const, accessToken, refreshToken, accessExpiresAt: accessExpiresAt.toISOString(), refreshExpiresAt: refreshExpiresAt.toISOString(), scope: 'TEST_PERSONA_MANAGEMENT' as const };
    }
    if (authorization.purpose !== 'CONVERSATION' || !authorization.creatorId) return { status: 'expired' as const };
    const selected = await prisma.creator.findFirst({ where: { id: authorization.creatorId, owners: { some: { userId: authorization.userId } }, OR: [{ profile: { status: 'APPROVED', isTestPersona: false } }, { profile: { status: 'DRAFT', isTestPersona: true } }] }, select: { id: true, profile: { select: { isTestPersona: true } } } });
    if (!selected || (selected.profile?.isTestPersona && !parseCodexTestCreatorIds(process.env.GPOINT_CODEX_TEST_CREATOR_IDS).has(selected.id))) return { status: 'expired' as const };
    const accessToken = secret();
    const refreshToken = secret();
    const accessExpiresAt = new Date(Date.now() + CODEX_ACCESS_TTL_MS);
    const refreshExpiresAt = new Date(Date.now() + CODEX_REFRESH_TTL_MS);
    const result = await prisma.$transaction(async tx => {
      const consumed = await tx.codexDeviceAuthorization.updateMany({ where: { id: authorization.id, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
      if (!consumed.count) return false;
      await tx.codexChatConnection.create({ data: { userId: authorization.userId!, creatorId: authorization.creatorId!, accessTokenHash: hashCodexCredential(accessToken), refreshTokenHash: hashCodexCredential(refreshToken), accessExpiresAt, refreshExpiresAt } });
      return true;
    });
    if (!result) return { status: 'expired' as const };
    return { status: 'connected' as const, accessToken, refreshToken, accessExpiresAt: accessExpiresAt.toISOString(), refreshExpiresAt: refreshExpiresAt.toISOString(), creatorId: authorization.creatorId, testPersona: selected.profile?.isTestPersona === true };
  }

  @Post('device/refresh') async refresh(@Body() body: unknown) {
    const refreshToken = bearer(body, 'refreshToken');
    const current = await prisma.codexChatConnection.findUnique({ where: { refreshTokenHash: hashCodexCredential(refreshToken) } });
    const now = new Date();
    if (!current) {
      const grant = await prisma.codexTestPersonaGrant.findUnique({ where: { refreshTokenHash: hashCodexCredential(refreshToken) } });
      if (!grant || grant.revokedAt || grant.refreshExpiresAt <= now || !isCodexOwnerAllowed(grant.userId, ownerIds())) throw new UnauthorizedException();
      const accessToken = secret();
      const nextRefreshToken = secret();
      const accessExpiresAt = new Date(Date.now() + CODEX_ACCESS_TTL_MS);
      const changed = await prisma.codexTestPersonaGrant.updateMany({ where: { id: grant.id, refreshTokenHash: hashCodexCredential(refreshToken), revokedAt: null, refreshExpiresAt: { gt: now } }, data: { accessTokenHash: hashCodexCredential(accessToken), refreshTokenHash: hashCodexCredential(nextRefreshToken), accessExpiresAt } });
      if (!changed.count) throw new UnauthorizedException();
      return { accessToken, refreshToken: nextRefreshToken, accessExpiresAt: accessExpiresAt.toISOString(), refreshExpiresAt: grant.refreshExpiresAt.toISOString(), scope: 'TEST_PERSONA_MANAGEMENT' as const };
    }
    if (!current || current.revokedAt || current.refreshExpiresAt <= now) throw new UnauthorizedException();
    const ownerIsCurrent = await isCodexRefreshOwnerCurrent(
      current.userId,
      current.creatorId,
      ownerIds(),
      async (userId, creatorId) => Boolean(await prisma.creatorOwner.findFirst({ where: { userId, creatorId }, select: { creatorId: true } })),
    );
    if (!ownerIsCurrent) throw new UnauthorizedException();
    const selected = await prisma.creator.findFirst({ where: { id: current.creatorId, OR: [{ profile: { status: 'APPROVED', isTestPersona: false } }, { profile: { status: 'DRAFT', isTestPersona: true } }] }, select: { id: true, profile: { select: { isTestPersona: true } } } });
    if (!selected || (selected.profile?.isTestPersona && !parseCodexTestCreatorIds(process.env.GPOINT_CODEX_TEST_CREATOR_IDS).has(selected.id))) throw new UnauthorizedException();
    const accessToken = secret();
    const nextRefreshToken = secret();
    const accessExpiresAt = new Date(Date.now() + CODEX_ACCESS_TTL_MS);
    const changed = await prisma.codexChatConnection.updateMany({ where: { id: current.id, refreshTokenHash: current.refreshTokenHash, revokedAt: null, refreshExpiresAt: { gt: now } }, data: { accessTokenHash: hashCodexCredential(accessToken), refreshTokenHash: hashCodexCredential(nextRefreshToken), accessExpiresAt } });
    if (!changed.count) throw new UnauthorizedException();
    return { accessToken, refreshToken: nextRefreshToken, accessExpiresAt: accessExpiresAt.toISOString(), refreshExpiresAt: current.refreshExpiresAt.toISOString(), creatorId: current.creatorId, testPersona: selected.profile?.isTestPersona === true };
  }

  @Post('connection/:creatorId/test-personas') async createTestPersona(@Param('creatorId') creatorId: string, @Headers() headers: Record<string, string | undefined>, @Body() body: TestPersonaInput) {
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const scoped = await resolveCodexMessageSession(token, creatorId, 'send', {
      now: Date.now, ownerUserIds: ownerIds(),
      findByAccessTokenHash: async hash => {
        const row = await prisma.codexChatConnection.findUnique({ where: { accessTokenHash: hash } });
        return row ? { id: row.id, userId: row.userId, creatorId: row.creatorId, accessTokenHash: row.accessTokenHash, accessExpiresAt: row.accessExpiresAt, revokedAt: row.revokedAt } : null;
      },
      isCurrentCreatorOwner: (userId, selectedId) => isCodexTestManagementAllowed(prisma, userId, selectedId),
    });
    if (!scoped) throw new UnauthorizedException();
    return createCodexTestPersona(prisma, scoped.userId, body);
  }

  @Post('test-personas') async createOwnerTestPersona(@Headers() headers: Record<string, string | undefined>, @Body() body: TestPersonaInput) {
    const ownerUserId = await this.testPersonaManagementOwner(headers);
    return createCodexTestPersona(prisma, ownerUserId, body, { managementGrant: true });
  }

  @Get('test-personas') async listOwnerTestPersonas(@Headers() headers: Record<string, string | undefined>) {
    return { items: await listCodexTestPersonas(prisma, await this.testPersonaManagementOwner(headers)) };
  }

  @Post('test-personas/:creatorId/subscribers') async ensureTestPersonaSubscribers(@Param('creatorId') creatorId: string, @Headers() headers: Record<string, string | undefined>) {
    const ownerUserId = await this.testPersonaManagementOwner(headers);
    return { items: await ensureCodexTestSubscribers(prisma, ownerUserId, creatorId) };
  }

  private testPersonaEros() {
    const eros = isGpointOwnedErosMode() ? createErosEngineClient() : null;
    if (!eros) throw new HttpException({ code: 'EROS_UNAVAILABLE' }, 503);
    return eros;
  }

  @Post('test-personas/:creatorId/subscribers/:subscriberId/sessions') async startTestPersonaSubscriberSession(
    @Param('creatorId') creatorId: string,
    @Param('subscriberId') subscriberId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: { forceNew?: unknown },
  ) {
    if (body?.forceNew !== undefined && typeof body.forceNew !== 'boolean') throw new BadRequestException({ code: 'invalid_session_options' });
    const ownerUserId = await this.testPersonaManagementOwner(headers);
    if (!testPersonaSessionLimiter.allow(`${ownerUserId}:${creatorId}:${subscriberId}`)) throw new HttpException({ code: 'RATE_LIMITED' }, 429);
    try { return await startCodexTestSubscriberSession(prisma, this.testPersonaEros(), ownerUserId, creatorId, subscriberId, body?.forceNew === true); }
    catch (error) {
      if (error instanceof ErosAdapterError) throw new HttpException({ code: error.code }, error.status);
      throw error;
    }
  }

  @Post('test-personas/:creatorId/subscribers/:subscriberId/messages') async sendTestPersonaSubscriberMessage(
    @Param('creatorId') creatorId: string,
    @Param('subscriberId') subscriberId: string,
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: { clientMessageId?: unknown; text?: unknown; memoryScope?: unknown },
  ) {
    if (typeof body?.text !== 'string' || typeof body.clientMessageId !== 'string') throw new BadRequestException({ code: 'invalid_message' });
    if (body.memoryScope !== undefined && !isErosMemoryScope(body.memoryScope)) throw new BadRequestException({ code: 'eros_memory_scope_invalid' });
    const ownerUserId = await this.testPersonaManagementOwner(headers);
    try {
      return await sendCodexTestSubscriberMessage(prisma, this.testPersonaEros(), ownerUserId, creatorId, subscriberId,
        body.clientMessageId, body.text, body.memoryScope);
    } catch (error) {
      if (error instanceof ErosAdapterError) throw new HttpException({ code: error.code }, error.status);
      throw error;
    }
  }

  @Get('test-personas/:creatorId/subscribers/:subscriberId/history') async readTestPersonaSubscriberHistory(
    @Param('creatorId') creatorId: string,
    @Param('subscriberId') subscriberId: string,
    @Headers() headers: Record<string, string | undefined>,
  ) {
    const ownerUserId = await this.testPersonaManagementOwner(headers);
    try { return await readCodexTestSubscriberHistory(prisma, this.testPersonaEros(), ownerUserId, creatorId, subscriberId); }
    catch (error) {
      if (error instanceof ErosAdapterError) throw new HttpException({ code: error.code }, error.status);
      throw error;
    }
  }

  @Post('test-personas/grant/revoke') async revokeTestPersonaManagement(@Headers() headers: Record<string, string | undefined>) {
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const grant = token ? await prisma.codexTestPersonaGrant.findUnique({ where: { accessTokenHash: hashCodexCredential(token) } }) : null;
    if (!grant || grant.revokedAt || !isCodexOwnerAllowed(grant.userId, ownerIds())) throw new UnauthorizedException();
    await prisma.codexTestPersonaGrant.updateMany({ where: { id: grant.id, userId: grant.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { revoked: true };
  }

  @Post('connection/:creatorId/revoke') async revoke(@Param('creatorId') creatorId: string, @Headers() headers: Record<string, string | undefined>) {
    const token = headers.authorization?.replace(/^Bearer\s+/i, '');
    const scoped = await resolveCodexMessageSession(token, creatorId, 'revoke', { now: Date.now, ownerUserIds: ownerIds(), findByAccessTokenHash: async hash => {
      const row = await prisma.codexChatConnection.findUnique({ where: { accessTokenHash: hash } });
      return row ? { id: row.id, userId: row.userId, creatorId: row.creatorId, accessTokenHash: row.accessTokenHash, accessExpiresAt: row.accessExpiresAt, revokedAt: row.revokedAt } : null;
    } });
    if (!scoped) throw new UnauthorizedException();
    await prisma.codexChatConnection.updateMany({ where: { id: scoped.connectionId, userId: scoped.userId, creatorId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { revoked: true };
  }
}
