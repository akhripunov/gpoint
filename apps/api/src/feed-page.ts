import { Prisma, type PrismaClient } from '@prisma/client';

type FeedPosition = { id: string; sort_time: Date; rank_pos: number };

/** Keep the boundary usable if the last visible post is subsequently removed. */
export function encodeFeedPosition(row: FeedPosition): string {
  return 'fp1.' + Buffer.from(JSON.stringify([row.sort_time.toISOString(), row.rank_pos, row.id])).toString('base64url');
}

function decodeFeedPosition(cursor: string): FeedPosition | null {
  if (!cursor.startsWith('fp1.') || cursor.length > 1024) return null;
  try {
    const [time, rank, id] = JSON.parse(Buffer.from(cursor.slice(4), 'base64url').toString('utf8'));
    const date = new Date(time);
    if (typeof time !== 'string' || !Number.isFinite(date.getTime()) || !Number.isInteger(rank) || rank < 0 || rank > 999
      || typeof id !== 'string' || !id.length || id.length > 256) return null;
    return { sort_time: date, rank_pos: rank, id };
  } catch { return null; }
}

/** Select only the next page of visible IDs before hydrating full posts. */
export async function selectFeedPage(db: PrismaClient, rankedIds: string[], blocked: string[], hidden: string[], cursor?: string) {
  const ranks = rankedIds.length
    ? Prisma.sql`VALUES ${Prisma.join(rankedIds.map((id, i) => Prisma.sql`(${id}::text, ${i}::int)`))}`
    : Prisma.sql`SELECT NULL::text, NULL::int WHERE false`;
  const block = blocked.length ? Prisma.sql`AND p."creatorId" NOT IN (${Prisma.join(blocked)})` : Prisma.empty;
  const hide = hidden.length ? Prisma.sql`AND p.id NOT IN (${Prisma.join(hidden)})` : Prisma.empty;
  const position = cursor ? decodeFeedPosition(cursor) : null;
  const after = position ? Prisma.sql`WHERE (sort_time, -rank_pos, id) < (${position.sort_time.toISOString()}::text::timestamp, ${-position.rank_pos}::int, ${position.id}::text)`
    : cursor ? Prisma.sql`WHERE (sort_time, -rank_pos, id) <
      (SELECT COALESCE(p."publishedAt", TIMESTAMP 'epoch'), -COALESCE(r.pos,999), p.id
       FROM "Post" p LEFT JOIN ranks r ON r."creatorId" = p."creatorId" WHERE p.id = ${cursor})` : Prisma.empty;
  return db.$queryRaw<FeedPosition[]>`
    WITH ranks("creatorId", pos) AS (${ranks}), eligible AS NOT MATERIALIZED (
      SELECT p.id, COALESCE(p."publishedAt", TIMESTAMP 'epoch') AS sort_time, COALESCE(r.pos,999) AS rank_pos
      FROM "Post" p JOIN "CreatorProfile" cp ON cp."creatorId" = p."creatorId" AND cp.status = 'APPROVED' AND NOT cp."isTestPersona"
      LEFT JOIN ranks r ON r."creatorId" = p."creatorId"
      WHERE p.status = 'PUBLISHED' AND (p.source <> 'TELEGRAM_CHANNEL' OR EXISTS (
        SELECT 1 FROM "PostMedia" pm JOIN "MediaAsset" m ON m.id = pm."mediaAssetId"
        WHERE pm."postId" = p.id AND m.status = 'READY' AND m.kind IN ('IMAGE','VIDEO')
      )) ${block} ${hide}
    )
    SELECT id, sort_time, rank_pos FROM eligible ${after}
    ORDER BY sort_time DESC, rank_pos ASC, id DESC LIMIT 13
  `;
}
