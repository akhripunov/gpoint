import { BadRequestException, Controller, Get, Headers, Query, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { ExploreResponseDTO, ExploreTab } from '../../../packages/contracts/src/index.js';
import { DISCOVERY_RANKING_CONFIG } from './discovery-ranking.js';
import { rankForYouCandidates } from './feed-ranking.js';
import { resolveSession } from './session.js';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';
import { exploreCreatorDto, exploreProfileMediaUrls } from './explore-dto.js';
export { exploreCreatorDto } from './explore-dto.js';

const prisma = new PrismaClient();
// Test personas must remain usable by internal workflows without appearing in Explore.
const publicDiscoveryFilter = `c.slug NOT LIKE 'me36-synthetic-%' AND c.slug NOT LIKE 'eros-test-%'`;
const allowedTabs = new Set<ExploreTab>(['new', 'popular', 'trending', 'for-you']);
const DEFAULT_LIMIT = DISCOVERY_RANKING_CONFIG.defaultLimit;
const MAX_LIMIT = DISCOVERY_RANKING_CONFIG.maxLimit;
type Cursor = { score: number; id: string };
function decodeCursor(value?: string): Cursor | undefined { if (!value) return undefined; try { const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Cursor; if (!parsed.id || !Number.isFinite(parsed.score)) throw new Error(); return parsed; } catch { throw new BadRequestException('invalid explore cursor'); } }
function encodeCursor(cursor: Cursor) { return Buffer.from(JSON.stringify(cursor)).toString('base64url'); }

export async function queryExplore(tab: ExploreTab, limit = DEFAULT_LIMIT, cursorValue?: string): Promise<ExploreResponseDTO> {
  const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, MAX_LIMIT));
  const cursor = decodeCursor(cursorValue);
  const score = tab === 'new' ? `EXTRACT(EPOCH FROM c."createdAt")` : tab === 'popular' ? `(
    COALESCE(COUNT(DISTINCT f."userId") FILTER (WHERE f."createdAt" >= NOW() - INTERVAL '30 days'), 0) * 4
    + COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '30 days' AND e."eventType" IN ('CREATOR_PROFILE_VIEW','POST_OPEN','REEL_START')), 0)
    + COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '30 days' AND e."eventType" = 'REEL_COMPLETE'), 0) * 2
    + COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '30 days' AND e."eventType" = 'VIP_CTA_CLICK'), 0) * 2
  )` : `(
    COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '24 hours' AND e."eventType" = 'CREATOR_PROFILE_VIEW'), 0)
    + COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '24 hours' AND e."eventType" IN ('FOLLOW_CREATOR','REEL_COMPLETE')), 0) * 4
    + COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '24 hours' AND e."eventType" = 'VIP_CTA_CLICK'), 0) * 2
    + COALESCE(COUNT(DISTINCT e.id) FILTER (WHERE e."createdAt" >= NOW() - INTERVAL '24 hours' AND e."eventType" IN ('CREATOR_IMPRESSION','POST_IMPRESSION','REEL_IMPRESSION')), 0) * 0.25
    + EXTRACT(EPOCH FROM c."createdAt") / 86400 / 1000
  )`;
  const cursorWhere = cursor ? `WHERE (score < ${cursor.score} OR (score = ${cursor.score} AND id > '${cursor.id.replaceAll("'", "''")}'))` : '';
  const rows = await prisma.$queryRawUnsafe<Array<{ id: string; slug: string; displayName: string; bio: string | null; avatarMediaId: string | null; coverMediaId: string | null; vipPriceStars: number | null; telegramTitle: string | null; telegramUsername: string | null; telegramDescription: string | null; score: number }>>(`
    WITH ranked AS (
      SELECT c.id, c.slug, c."displayName", cp.bio, cp."avatarMediaId", cp."coverMediaId", tc.title AS "telegramTitle", tc.username AS "telegramUsername", tc.description AS "telegramDescription", MIN(v."priceStars") FILTER (WHERE v.status = 'ACTIVE') AS "vipPriceStars", ${score} AS score
      FROM "Creator" c JOIN "CreatorProfile" cp ON cp."creatorId" = c.id AND cp.status = 'APPROVED'
      LEFT JOIN "TelegramChannel" tc ON tc."creatorId" = c.id AND tc.status = 'CONNECTED'
      LEFT JOIN "Follow" f ON f."creatorId" = c.id LEFT JOIN "ProductEvent" e ON e."creatorId" = c.id LEFT JOIN "VipOffer" v ON v."creatorId" = c.id
      WHERE ${publicDiscoveryFilter}
      GROUP BY c.id, c.slug, c."displayName", cp.bio, cp."avatarMediaId", cp."coverMediaId", tc.title, tc.username, tc.description
    ) SELECT * FROM ranked ${cursorWhere} ORDER BY score DESC, id ASC LIMIT ${safeLimit + 1}`);
  const page = rows.slice(0, safeLimit);
  const avatars = await connectedTelegramChannelAvatarUrls(page.map(row => row.id), prisma);
  const profileMedia = await exploreProfileMediaUrls(page, prisma);
  const items = page.map(row => exploreCreatorDto(row, avatars.get(row.id) ?? profileMedia.avatars.get(row.id) ?? null, profileMedia.covers.get(row.id) ?? null));
  const last = rows.length > safeLimit ? rows[safeLimit - 1] : undefined;
  return { tab, items, nextCursor: last ? encodeCursor({ score: Number(last.score), id: last.id }) : null };
}

export async function queryForYou(userId: string, limit = DEFAULT_LIMIT, cursorValue?: string): Promise<ExploreResponseDTO> {
  const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_LIMIT, MAX_LIMIT));
  const cursor = decodeCursor(cursorValue);
  const preferences = await prisma.userPreference.findMany({ where: { userId }, select: { preferenceType: true, entityType: true, entityId: true } });
  const blockedCreators = new Set(preferences.filter(p => p.preferenceType === 'DO_NOT_RECOMMEND_CREATOR' && p.entityType === 'CREATOR').map(p => p.entityId));
  const hiddenItems = new Set(preferences.filter(p => p.preferenceType === 'NOT_INTERESTED').map(p => `${p.entityType}:${p.entityId}`));
  // Aggregate each one-to-many relation independently. The former combined
  // join repeated every user event for each global event, follow and offer.
  // Keep that historical multiplicity as a number for ranking compatibility.
  const candidates = await prisma.$queryRaw<Array<{ id: string; slug: string; displayName: string; bio: string | null; avatarMediaId: string | null; coverMediaId: string | null; vipPriceStars: number | null; telegramTitle: string | null; telegramUsername: string | null; telegramDescription: string | null; tagsJson: string; globalScore: bigint; impressions: bigint; opens: bigint; eventMultiplicity: number; events: Array<{ eventType: string; createdAt: string }> }>>`
    WITH global_events AS (
      SELECT "creatorId", count(*) AS total,
        count(*) FILTER (WHERE "eventType" IN ('CREATOR_PROFILE_VIEW','POST_OPEN','REEL_START')) AS opens,
        count(*) FILTER (WHERE "eventType" IN ('REEL_COMPLETE','VIP_CTA_CLICK')) AS strong
      FROM "ProductEvent" GROUP BY "creatorId"
    ), follows AS (
      SELECT "creatorId", count(*) AS total FROM "Follow" GROUP BY "creatorId"
    ), offers AS (
      SELECT "creatorId", count(*) AS total, min("priceStars") FILTER (WHERE status = 'ACTIVE') AS price
      FROM "VipOffer" GROUP BY "creatorId"
    ), user_events AS (
      SELECT "creatorId",
        count(*) FILTER (WHERE "eventType" IN ('CREATOR_IMPRESSION','POST_IMPRESSION','REEL_IMPRESSION')) AS impressions,
        count(*) FILTER (WHERE "eventType" IN ('CREATOR_PROFILE_VIEW','POST_OPEN','REEL_START','REEL_COMPLETE','VIP_CTA_CLICK')) AS opens,
        json_agg(json_build_object('eventType', "eventType", 'createdAt', "createdAt")) AS events
      FROM "ProductEvent"
      WHERE "userId" = ${userId} AND "createdAt" >= GREATEST(NOW() - INTERVAL '90 days',
        COALESCE((SELECT "personalizationResetAt" FROM "User" WHERE id = ${userId}), TIMESTAMP 'epoch'))
      GROUP BY "creatorId"
    )
    SELECT c.id, c.slug, c."displayName", cp.bio, cp."avatarMediaId", cp."coverMediaId",
      tc.title AS "telegramTitle", tc.username AS "telegramUsername", tc.description AS "telegramDescription",
      o.price AS "vipPriceStars", cp."tagsJson",
      (COALESCE(f.total,0) * 4 + COALESCE(e.opens,0) + COALESCE(e.strong,0) * 2)::bigint AS "globalScore",
      COALESCE(u.impressions,0)::bigint AS impressions, COALESCE(u.opens,0)::bigint AS opens,
      (GREATEST(1,COALESCE(f.total,0)) * GREATEST(1,COALESCE(e.total,0)) * GREATEST(1,COALESCE(o.total,0)))::double precision AS "eventMultiplicity",
      COALESCE(u.events, '[]'::json) AS events
    FROM "Creator" c JOIN "CreatorProfile" cp ON cp."creatorId" = c.id AND cp.status = 'APPROVED'
    LEFT JOIN "TelegramChannel" tc ON tc."creatorId" = c.id AND tc.status = 'CONNECTED'
    LEFT JOIN global_events e ON e."creatorId" = c.id
    LEFT JOIN follows f ON f."creatorId" = c.id
    LEFT JOIN offers o ON o."creatorId" = c.id
    LEFT JOIN user_events u ON u."creatorId" = c.id
    WHERE ${Prisma.raw(publicDiscoveryFilter)}`;
  const ranked = rankForYouCandidates(candidates, blockedCreators, hiddenItems, Date.now(), cursor ? Infinity : safeLimit + 1);
  const diversified = ranked;
  const filtered = cursor ? diversified.filter(x => x.score < cursor.score || (x.score === cursor.score && x.id > cursor.id)) : diversified;
  const page = filtered.slice(0, safeLimit);
  const avatars = await connectedTelegramChannelAvatarUrls(page.map(c => c.id), prisma);
  const profileMedia = await exploreProfileMediaUrls(page, prisma);
  const items = page.map(c => exploreCreatorDto(c, avatars.get(c.id) ?? profileMedia.avatars.get(c.id) ?? null, profileMedia.covers.get(c.id) ?? null));
  const last = filtered.length > safeLimit ? filtered[safeLimit - 1] : undefined;
  return { tab: 'for-you', items, nextCursor: last ? encodeCursor({ score: last.score, id: last.id }) : null };
}


@Controller('explore')
export class ExploreController {
  @Get() async get(@Headers() h: Record<string, string | undefined>, @Query('tab') tab = 'trending', @Query('mode') mode?: string, @Query('limit') limit?: string, @Query('cursor') cursor?: string): Promise<ExploreResponseDTO> { const selected = (mode ?? tab) as ExploreTab; if (!allowedTabs.has(selected)) throw new BadRequestException('invalid explore mode'); if (selected === 'for-you') { const userId = resolveSession(h.authorization?.replace(/^Bearer\s+/i, '')); if (!userId) throw new UnauthorizedException(); return queryForYou(userId, Number(limit) || DEFAULT_LIMIT, cursor); } return queryExplore(selected, Number(limit) || DEFAULT_LIMIT, cursor); }
}
