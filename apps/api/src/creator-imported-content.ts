import { BadRequestException, Controller, Get, Headers, NotFoundException, Param, Patch, Query, UnauthorizedException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { resolveSession } from './session.js';
import { localizedPostCaption } from './post-localization.js';

const prisma = new PrismaClient();
export const IMPORTED_CONTENT_PAGE_SIZE = 24;
export type ImportedContentFilter = 'ALL' | 'POSTS' | 'REELS';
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
  if (value === 'POSTS' || value === 'REELS') return value;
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
    where: { id: postId, creatorId: owner.creatorId, source: 'TELEGRAM_CHANNEL' },
    data: { status: 'HIDDEN' },
  });
  if (changed.count !== 1) throw new NotFoundException('imported post not found');
  return { status: 'HIDDEN' as const };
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

export async function creatorImportedContentForSession(
  authorization: string | undefined,
  query: { filter?: string; cursor?: string },
  database: ImportedContentDb = prisma,
  acceptLanguage?: string,
) {
  const userId = resolveSession(authorization?.replace(/^Bearer\s+/i, ''));
  if (!userId) throw new UnauthorizedException();
  const owner = await database.creatorOwner.findFirst({
    where: { userId, role: 'OWNER', creator: { profile: { isTestPersona: false } } },
    select: { creatorId: true },
  });
  if (!owner) throw new NotFoundException('creator not found');

  const filter = parseFilter(query.filter);
  const cursor = decodeCursor(query.cursor);
  const typeClause = filter === 'POSTS'
    ? Prisma.sql`AND p."isReel" = false`
    : filter === 'REELS' ? Prisma.sql`AND p."isReel" = true` : Prisma.empty;
  const cursorClause = cursor
    ? Prisma.sql`AND (COALESCE(p."telegramPublishedAt", p."publishedAt", p."createdAt") < ${cursor.at} OR (COALESCE(p."telegramPublishedAt", p."publishedAt", p."createdAt") = ${cursor.at} AND p."id" < ${cursor.id}))`
    : Prisma.empty;

  const [totalPosts, totalReels, rows] = await Promise.all([
    database.post.count({ where: { creatorId: owner.creatorId, source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED', isReel: false } }),
    database.post.count({ where: { creatorId: owner.creatorId, source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED', isReel: true } }),
    database.$queryRaw<OrderedPost[]>(Prisma.sql`
      SELECT p."id", COALESCE(p."telegramPublishedAt", p."publishedAt", p."createdAt") AS "sortAt"
      FROM "Post" p
      WHERE p."creatorId" = ${owner.creatorId} AND p."source" = 'TELEGRAM_CHANNEL' AND p."status" = 'PUBLISHED'
      ${typeClause} ${cursorClause}
      ORDER BY COALESCE(p."telegramPublishedAt", p."publishedAt", p."createdAt") DESC, p."id" DESC
      LIMIT ${IMPORTED_CONTENT_PAGE_SIZE + 1}
    `),
  ]);

  const hasMore = rows.length > IMPORTED_CONTENT_PAGE_SIZE;
  const pageRows = rows.slice(0, IMPORTED_CONTENT_PAGE_SIZE);
  const orderedIds = pageRows.map((row) => row.id);
  const records = orderedIds.length ? await database.post.findMany({
    where: { id: { in: orderedIds }, creatorId: owner.creatorId, source: 'TELEGRAM_CHANNEL', status: 'PUBLISHED' },
    include: { translations: { where: { language: 'en' }, orderBy: { updatedAt: 'desc' } }, media: { include: { media: true }, orderBy: { sortOrder: 'asc' } }, telegramChannel: { select: { username: true } } },
  }) : [];
  const byId = new Map(records.map((post: any) => [post.id, post]));
  const items = pageRows.flatMap((ordered) => {
    const post: any = byId.get(ordered.id);
    if (!post) return [];
    const telegramUrl = (post.telegramSourceChatId ? post.telegramSourceUsername : post.telegramChannel?.username) && post.telegramMessageId
      ? `https://t.me/${post.telegramSourceChatId ? post.telegramSourceUsername : post.telegramChannel.username}/${post.telegramMessageId}`
      : null;
    return [{
      id: post.id,
      type: post.isReel ? 'REEL' : 'POST',
      caption: localizedPostCaption(post, acceptLanguage),
      status: post.status,
      publishedAt: ordered.sortAt.toISOString(),
      telegramUrl,
      media: post.media.map((entry: any) => ({
        id: entry.media.id,
        kind: entry.media.kind,
        readUrl: `/media/assets/${encodeURIComponent(entry.media.id)}`,
      })),
    }];
  });
  const last = pageRows.at(-1);
  return {
    stats: { totalImported: totalPosts + totalReels, posts: totalPosts, reels: totalReels },
    items,
    nextCursor: hasMore && last ? encodeCursor({ at: last.sortAt, id: last.id }) : null,
  };
}

@Controller('creator')
export class CreatorImportedContentController {
  @Get('me/imported-content')
  async list(@Headers() headers: Record<string, string | undefined>, @Query('filter') filter?: string, @Query('cursor') cursor?: string) {
    return creatorImportedContentForSession(headers.authorization, { filter, cursor }, prisma, headers['accept-language']);
  }

  @Patch('me/imported-content/:id/hide')
  async hide(@Headers() headers: Record<string, string | undefined>, @Param('id') id: string) {
    return hideImportedContentForSession(headers.authorization, id);
  }
}
