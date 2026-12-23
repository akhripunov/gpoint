import { BadRequestException, Controller, Get, Headers, NotFoundException, Param, Patch, Query, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { contentLanguage, localizedPostCaption } from './post-localization.js';
import { resolveSession } from './session.js';
import { miniAppMediaUrl } from './telegram-publication-visibility.js';

const prisma = new PrismaClient();
export const IMPORTED_CONTENT_PAGE_SIZE = 24;
export type ImportedContentFilter = 'ALL' | 'POSTS' | 'REELS' | 'PUBLISHED' | 'PROCESSING' | 'ATTENTION' | 'HIDDEN';
type Cursor = { at: Date; id: string };
type OrderedPost = { id: string; sortAt: Date };
type ImportedContentDb = {
  creatorOwner: { findFirst(args: unknown): Promise<{ creatorId: string } | null> };
  post: {
    count(args: unknown): Promise<number>;
    findMany(args: unknown): Promise<any[]>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>;
};

function parseFilter(value: string | undefined): ImportedContentFilter {
  if (!value || value === 'ALL') return 'ALL';
  if (['POSTS','REELS','PUBLISHED','PROCESSING','ATTENTION','HIDDEN'].includes(value)) return value as ImportedContentFilter;
  throw new BadRequestException('invalid content filter');
}

export async function hideImportedContentForSession(authorization: string | undefined, postId: string, database: ImportedContentDb = prisma) {
  const userId = resolveSession(authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const owner = await database.creatorOwner.findFirst({
    where: { userId, role: 'OWNER', creator: { profile: { isTestPersona: false } } },
    select: { creatorId: true },
  });
  if (!owner) throw new NotFoundException('creator not found');
  const changed = await database.post.updateMany({
    where: { id: postId, creatorId: owner.creatorId, source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED' },
    data: { status: 'HIDDEN' },
  });
  if (changed.count !== 1) throw new NotFoundException('imported post not found');
  return { status: 'HIDDEN' as const };
}

/** Archive only terminal, unpublished source groups. The job and ledger remain intact. */
export async function archiveImportedContentForSession(authorization: string | undefined, jobId: string, database: PrismaClient = prisma) {
  const userId = resolveSession(authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const owner = await database.creatorOwner.findFirst({
    where: { userId, role: 'OWNER', creator: { profile: { isTestPersona: false } } }, select: { creatorId: true },
  });
  if (!owner) throw new NotFoundException('creator not found');
  return database.$transaction(async tx => {
    const initial = await tx.smartImportJob.findUnique({ where: { id: jobId } });
    if (!initial) throw new NotFoundException('import not found');
    // Match the processor's source lock, then serialize with channel ingestion.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${initial.channelId + ':' + initial.chatId + ':' + (initial.groupId ?? initial.messageId)}))`;
    await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${initial.channelId} FOR UPDATE`;
    const channel = await tx.telegramChannel.findFirst({ where: { id: initial.channelId, creatorId: owner.creatorId } });
    if (!channel) throw new NotFoundException('import not found');
    const source = { channelId: initial.channelId, chatId: initial.chatId,
      ...(initial.groupId ? { groupId: initial.groupId } : { messageId: initial.messageId, groupId: null }) };
    await tx.$queryRaw`SELECT "id" FROM "SmartImportJob" WHERE "channelId" = ${initial.channelId}
      AND "chatId" = ${initial.chatId} AND ((${initial.groupId}::text IS NOT NULL AND "groupId" = ${initial.groupId})
        OR (${initial.groupId}::text IS NULL AND "groupId" IS NULL AND "messageId" = ${initial.messageId}))
      ORDER BY "id" FOR UPDATE`;
    const jobs = await tx.smartImportJob.findMany({ where: source });
    if (!jobs.some(j => j.id === jobId)) throw new NotFoundException('import not found');
    // A previous connection may now belong to a different owner. Require the
    // same ownership evidence used by the dashboard for historical channels.
    for (const job of jobs) {
      const connectedAt = (job.result as any)?.connectedAt;
      if (channel.telegramChatId === job.chatId && typeof connectedAt === 'string'
        && connectedAt === channel.connectedAt?.toISOString()) continue;
      if (typeof connectedAt !== 'string' || !await tx.productEvent.findFirst({ where: {
        creatorId: owner.creatorId, eventType: 'SMART_IMPORT_CHANNEL_CONSENT', entityType: 'TELEGRAM_CHANNEL',
        entityId: channel.id, AND: [
          { metadataJson: { path: ['chatId'], equals: job.chatId } },
          { metadataJson: { path: ['connectedAt'], equals: connectedAt } },
        ],
      }, select: { id: true } })) throw new NotFoundException('import not found');
    }
    const ids = jobs.map(j => j.messageId);
    const post = await tx.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: initial.chatId,
      OR: [{ telegramMessageId: { in: ids } }, ...(initial.groupId ? [{ telegramMediaGroupId: initial.groupId }] : [])] }, select: { id: true } });
    if (post || jobs.some(j => !['REVIEW','SKIPPED'].includes(j.state) || (j.result as any)?.postId))
      throw new BadRequestException('only failed unpublished imports can be removed');
    await tx.smartImportJob.updateMany({ where: { ...source, archivedAt: null },
      data: { archivedAt: new Date(), archivedBy: userId } });
    return { status: 'ARCHIVED' as const };
  });
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify({ at: cursor.at.toISOString(), id: cursor.id })).toString('base64url');
}

function decodeCursor(value: string | undefined): Cursor | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { at?: unknown; id?: unknown };
    if (typeof parsed.at !== 'string' || typeof parsed.id !== 'string' || !parsed.id || parsed.id.length > 128) throw new Error('invalid cursor');
    const at = new Date(parsed.at);
    if (!Number.isFinite(at.getTime()) || at.toISOString() !== parsed.at) throw new Error('invalid cursor');
    return { at, id: parsed.id };
  } catch {
    throw new BadRequestException('invalid pagination cursor');
  }
}

const reasons: Record<string, string> = {
  'budget-paused': 'Daily import budget reached.',
  'processing-unavailable': 'Processing is temporarily unavailable.',
  'analysis-provider-network': 'The content check could not reach the provider.',
  'analysis-provider-incomplete': 'The content check returned an incomplete response.',
  'analysis-cost-unknown': 'The content check cost could not be confirmed.',
  'analysis-cost-exceeded': 'The content check exceeded its reserved cost.',
  'analysis-invalid-json': 'The content check returned invalid JSON.',
  'analysis-invalid-fields': 'The content check returned invalid fields.',
  'analysis-invalid-media': 'The content check returned inconsistent media identifiers.',
  'analysis-invalid-text': 'The content check returned text outside the original caption.',
  'analysis-invalid-decision': 'The content check returned an invalid import decision.',
  'safety-unavailable': 'Safety checks are temporarily unavailable.',
  'analysis-uncertain': 'The content check could not reach a safe decision.',
  'ordinary-analysis-not-safe': 'The content check could not reach a safe decision.',
  'ordinary-publication-unavailable': 'The content check could not reach a safe decision.',
  'video-duration-limit': 'The video exceeds processing limits.',
  'frame-limit': 'The video exceeds processing limits.',
  'album-part-excluded': 'The complete album could not be processed.',
  'album-reconciliation-required': 'The complete album could not be processed.',
  'partial-media': 'The complete publication could not be processed.',
  'channel-consent-required': 'Channel rights confirmation is unavailable.',
  'author-age-required': 'The creator age confirmation is unavailable.',
  'semantic-block': 'The publication did not pass the safety check.',
  'independent-safety-blocked': 'The publication did not pass the safety check.',
  'semantic-skip': 'The publication was not selected by the import rules.',
  'channel-or-settings': 'Check the channel status or import settings.',
  'ineligible-edit': 'Check the channel status or import settings.',
  'analysis-plan-changed': 'The publication changed during processing.',
  'ambiguous-edit-order': 'The order of edits could not be determined.',
  'previous-ai-attempt': 'The previous analysis could not be safely repeated.',
  'private-data-screen': 'The publication may contain private information.',
  'lease-expired': 'Processing was interrupted.',
  'superseded': 'A newer revision replaced this publication.',
  'published': '', 'pending-moderation': 'The publication requires a safety check.',
};
export function importedJobStatus(state: string, reason: string | null, nextAttemptAt: Date | null, now = new Date()) {
  if (state === 'QUEUED') return 'QUEUED';
  if (state === 'PROCESSING') return 'PROCESSING';
  if (state === 'RETRY') return nextAttemptAt && nextAttemptAt.getTime() > now.getTime() ? 'RETRY' : 'QUEUED';
  if (state === 'SKIPPED') return 'NOT_PUBLISHED';
  if (state === 'REVIEW' || state === 'DONE') return 'REVIEW';
  return 'REVIEW';
}
export function importedReason(reason: string | null) {
  const http = reason?.match(/^analysis-provider-http-([1-5]\d\d)$/);
  return http ? `The content check provider returned HTTP ${http[1]}.` : reason && reasons[reason] || 'Unable to determine the reason.';
}

// A single SQL snapshot supplies identity, latest revision, counts and keyset page.
// Source identity includes the channel and chat; albums share one identity.
export async function creatorImportedContentForSession(
  authorization: string | undefined, query: { filter?: string; cursor?: string; language?: string },
  database: ImportedContentDb = prisma,
) {
  const userId = resolveSession(authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const owner = await database.creatorOwner.findFirst({ where: { userId, role: 'OWNER', creator: { profile: { isTestPersona: false } } }, select: { creatorId: true } });
  if (!owner) throw new NotFoundException('creator not found');
  const filter = parseFilter(query.filter);
  const cursor = decodeCursor(query.cursor);
  const cursorClause = cursor ? Prisma.sql`AND ("sortAt", "key") < (${cursor.at}, ${cursor.id})` : Prisma.empty;
  const filterClause = filter === 'ALL' ? Prisma.empty
    : filter === 'POSTS' ? Prisma.sql`AND NOT "reel"`
    : filter === 'REELS' ? Prisma.sql`AND "reel"`
    : filter === 'PUBLISHED' ? Prisma.sql`AND "displayStatus" = 'PUBLISHED'`
    : filter === 'HIDDEN' ? Prisma.sql`AND "displayStatus" = 'HIDDEN'`
    : filter === 'PROCESSING' ? Prisma.sql`AND "displayStatus" IN ('QUEUED','PROCESSING','RETRY')`
    : Prisma.sql`AND "displayStatus" IN ('REVIEW','NOT_PUBLISHED')`;
  type Row = { key: string; postId: string | null; jobId: string | null; sortAt: Date; displayStatus: string; reason: string | null; nextAttemptAt: Date | null; reel: boolean; jobState: string | null; messageId: number | null; username: string | null; channelStatus: string };
  type Totals = { posts: number; reels: number; attention: number; processing: number };
  const rows = await database.$queryRaw<{ totals: Totals; page: Row[] }[]>(Prisma.sql`
    WITH channels AS (
      SELECT * FROM "TelegramChannel" WHERE "creatorId" = ${owner.creatorId}
    ), posts AS (
      SELECT p.* FROM "Post" p
      WHERE p."creatorId" = ${owner.creatorId} AND p.source = 'TELEGRAM_CHANNEL' AND p.status IN ('PUBLISHED','HIDDEN')
    ), owned_jobs AS (
      SELECT j.* FROM "SmartImportJob" j JOIN channels c ON c.id = j."channelId"
      WHERE
        c."telegramChatId" = j."chatId"
        OR EXISTS (
          SELECT 1 FROM "ProductEvent" e WHERE e."creatorId" = ${owner.creatorId}
            AND e."eventType" = 'SMART_IMPORT_CHANNEL_CONSENT' AND e."entityType" = 'TELEGRAM_CHANNEL'
            AND e."entityId" = j."channelId" AND e."metadataJson"->>'chatId' = j."chatId"
            AND e."metadataJson"->>'connectedAt' = j.result->>'connectedAt'
        )
        OR EXISTS (
          SELECT 1 FROM posts p WHERE p."telegramChannelId" = j."channelId" AND p."telegramSourceChatId" = j."chatId"
            AND (p."telegramMessageId" = j."messageId" OR (j."groupId" IS NOT NULL AND p."telegramMediaGroupId" = j."groupId"))
        )
    ), latest AS (
      SELECT DISTINCT ON (j."channelId", j."chatId", COALESCE('g:' || j."groupId", 'm:' || j."messageId"::text)) j.*
      FROM owned_jobs j
      ORDER BY j."channelId", j."chatId", COALESCE('g:' || j."groupId", 'm:' || j."messageId"::text), j."createdAt" DESC, j.id DESC
    ), linked AS (
      SELECT j.*, p.id AS "postId", p.status AS "postStatus", p."isReel" AS "postReel",
        ((c."telegramChatId" = j."chatId" AND
          j.result->>'connectedAt' = to_char(c."connectedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) OR EXISTS (
          SELECT 1 FROM "ProductEvent" e WHERE e."creatorId" = ${owner.creatorId}
            AND e."eventType" = 'SMART_IMPORT_CHANNEL_CONSENT' AND e."entityType" = 'TELEGRAM_CHANNEL'
            AND e."entityId" = j."channelId" AND e."metadataJson"->>'chatId' = j."chatId"
            AND e."metadataJson"->>'connectedAt' = j.result->>'connectedAt'
        )) AS "archiveOwned",
        COALESCE(p."telegramSourceUsername", CASE WHEN c."telegramChatId" = j."chatId" THEN c.username END) AS username,
        CASE WHEN c."telegramChatId" IS DISTINCT FROM j."chatId" THEN 'PREVIOUS'
          WHEN c.status = 'CONNECTED' THEN 'CONNECTED' ELSE 'DISCONNECTED' END AS "channelStatus",
        ROW_NUMBER() OVER (PARTITION BY j."channelId",j."chatId",COALESCE('g:' || j."groupId", 'm:' || j."messageId"::text) ORDER BY p.id) AS rn
      FROM latest j JOIN channels c ON c.id = j."channelId"
      LEFT JOIN posts p ON p."telegramChannelId" = j."channelId" AND p."telegramSourceChatId" = j."chatId"
        AND ((j.result->>'postId' = p.id AND (p."telegramMessageId" = j."messageId" OR (j."groupId" IS NOT NULL AND p."telegramMediaGroupId" = j."groupId")))
          OR (j."groupId" IS NOT NULL AND p."telegramMediaGroupId" = j."groupId")
          OR (j."groupId" IS NULL AND p."telegramMessageId" = j."messageId"))
    ), unified AS (
      SELECT 'j:' || j."channelId" || ':' || j."chatId" || ':' || COALESCE('g:' || j."groupId", 'm:' || j."messageId"::text) AS key,
        j."postId" AS "postId", j.id AS "jobId",
        CASE WHEN j."archiveOwned" AND NOT EXISTS (
          SELECT 1 FROM "SmartImportJob" s WHERE s."channelId" = j."channelId" AND s."chatId" = j."chatId"
            AND ((j."groupId" IS NOT NULL AND s."groupId" = j."groupId") OR
              (j."groupId" IS NULL AND s."groupId" IS NULL AND s."messageId" = j."messageId"))
            AND (s.state NOT IN ('REVIEW','SKIPPED') OR s.result->>'postId' IS NOT NULL)
        ) AND NOT EXISTS (
          SELECT 1 FROM "Post" p WHERE p."telegramChannelId" = j."channelId" AND p."telegramSourceChatId" = j."chatId"
            AND (p."telegramMessageId" = j."messageId" OR (j."groupId" IS NOT NULL AND p."telegramMediaGroupId" = j."groupId"))
        ) THEN j.state ELSE NULL END AS "jobState", j."createdAt" AS "sortAt",
        CASE WHEN j."postStatus" = 'PUBLISHED' THEN 'PUBLISHED'
          WHEN j."postStatus" = 'HIDDEN' THEN 'HIDDEN'
          WHEN j.state = 'QUEUED' THEN 'QUEUED' WHEN j.state = 'PROCESSING' THEN 'PROCESSING'
          WHEN j.state = 'RETRY' THEN CASE WHEN j."nextAttemptAt" > CURRENT_TIMESTAMP THEN 'RETRY' ELSE 'QUEUED' END
          WHEN j.state = 'SKIPPED' THEN 'NOT_PUBLISHED' ELSE 'REVIEW' END AS "displayStatus",
        j.reason, CASE WHEN j.state = 'RETRY' THEN j."nextAttemptAt" ELSE NULL END AS "nextAttemptAt",
        COALESCE(j."postReel", (j.payload ? 'video' AND j."groupId" IS NULL), false) AS reel,
        j."messageId", j.username, j."channelStatus"
      FROM linked j WHERE rn = 1 AND j."archivedAt" IS NULL
      UNION ALL
      SELECT 'p:' || p.id, p.id, NULL, NULL, COALESCE(p."telegramPublishedAt",p."publishedAt",p."createdAt"),
        p.status, NULL, NULL, p."isReel", p."telegramMessageId", p."telegramSourceUsername",
        CASE WHEN c."telegramChatId" IS DISTINCT FROM p."telegramSourceChatId" OR c.id IS NULL THEN 'PREVIOUS'
          WHEN c.status = 'CONNECTED' THEN 'CONNECTED' ELSE 'DISCONNECTED' END
      FROM posts p LEFT JOIN channels c ON c.id = p."telegramChannelId" WHERE NOT EXISTS (SELECT 1 FROM linked j WHERE j."postId" = p.id)
    ), totals AS (
      SELECT count(*) FILTER (WHERE "displayStatus"='PUBLISHED' AND NOT reel)::int AS posts,
        count(*) FILTER (WHERE "displayStatus"='PUBLISHED' AND reel)::int AS reels,
        count(*) FILTER (WHERE "displayStatus" IN ('REVIEW','NOT_PUBLISHED'))::int AS attention,
        count(*) FILTER (WHERE "displayStatus" IN ('QUEUED','PROCESSING','RETRY'))::int AS processing FROM unified
    ), page AS (SELECT * FROM unified WHERE true ${filterClause} ${cursorClause} ORDER BY "sortAt" DESC, key DESC LIMIT ${IMPORTED_CONTENT_PAGE_SIZE+1})
    SELECT row_to_json(totals) AS totals, COALESCE((SELECT json_agg(page ORDER BY "sortAt" DESC, key DESC) FROM page), '[]'::json) AS page FROM totals
  `);
  const result = rows[0] ?? { totals: { posts: 0, reels: 0, attention: 0, processing: 0 }, page: [] };
  const page = result.page.slice(0, IMPORTED_CONTENT_PAGE_SIZE);
  const ids = page.flatMap(r => r.postId ? [r.postId] : []);
  const posts = ids.length ? await database.post.findMany({ where: { id: { in: ids }, creatorId: owner.creatorId, source: 'TELEGRAM_CHANNEL', status: { in: ['PUBLISHED','HIDDEN'] } },
    include: { media: { include: { media: true }, orderBy: { sortOrder: 'asc' } }, translations: true } }) : [];
  const byId = new Map(posts.map(p => [p.id, p]));
  const items = page.map(r => {
    const post: any = r.postId ? byId.get(r.postId) : null;
    const status = (r.displayStatus === 'PUBLISHED' || r.displayStatus === 'HIDDEN') && !post ? 'REVIEW' : r.displayStatus;
    const visible = !!post && (status === 'PUBLISHED' || status === 'HIDDEN');
    return { id: r.key, postId: visible ? post.id : null,
      dismissJobId: !r.postId && r.jobId && ['REVIEW','SKIPPED'].includes(r.jobState ?? '') ? r.jobId : null, type: r.reel ? 'REEL' : 'POST',
      channelStatus: r.channelStatus, caption: visible ? localizedPostCaption(post, contentLanguage(query.language)) : null, status,
      reason: ['PUBLISHED','HIDDEN','QUEUED','PROCESSING'].includes(status) ? null : importedReason(r.reason),
      nextAttemptAt: status === 'RETRY' && r.nextAttemptAt ? new Date(r.nextAttemptAt).toISOString() : null,
      publishedAt: new Date(r.sortAt).toISOString(),
      telegramUrl: r.username && /^[a-zA-Z0-9_]{5,32}$/.test(r.username) && r.messageId ? `https://t.me/${r.username}/${r.messageId}` : null,
      media: visible ? post.media.map((e: any) => ({ id: e.media.id, kind: e.media.kind, readUrl: miniAppMediaUrl(e.media.id, 'TELEGRAM_CHANNEL', true) })) : [] };
  });
  const last = page.at(-1);
  return { stats: { ...result.totals, totalImported: result.totals.posts + result.totals.reels }, items,
    nextCursor: result.page.length > IMPORTED_CONTENT_PAGE_SIZE && last ? encodeCursor({ at: new Date(last.sortAt), id: last.key }) : null };
}

@Controller('creator')
export class CreatorImportedContentController {
  @Get('me/imported-content')
  async list(@Headers() headers: Record<string, string | undefined>, @Query('filter') filter?: string, @Query('cursor') cursor?: string) {
    return creatorImportedContentForSession(headers.authorization, { filter, cursor, language: headers['accept-language'] });
  }

  @Patch('me/imported-content/jobs/:id/archive')
  async archive(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return archiveImportedContentForSession(headers.authorization, id);
  }

  @Patch('me/imported-content/:id/hide')
  async hide(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return hideImportedContentForSession(headers.authorization, id);
  }
}
