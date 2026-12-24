import { miniAppMediaUrl, telegramMediaPost } from './telegram-publication-visibility.js';
import { localizedPostCaption, contentLanguage } from './post-localization.js';
import { Body, Controller, Delete, Get, Headers, NotFoundException, Param, Post, Query, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { PostDTO } from '../../../packages/contracts/src/index.js';
import { queryForYou } from './explore.js';
import { resolveSession } from './session.js';
import { imageUrl } from './media-delivery.js';
import { videoThumbnailUrl } from './media-thumbnail.js';
import { encodeFeedPosition, selectFeedPage } from './feed-page.js';
import { notificationProvider } from './notifications.js';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';

const prisma = new PrismaClient();
function userId(h: Record<string, string | undefined>) { const id = resolveSession(h.authorization?.replace(/^Bearer\s+/i, '')); if (!id) throw new UnauthorizedException(); return id; }
export async function postDto(p: any, uid: string, channelAvatarUrl: string | null = null, language = 'en'): Promise<PostDTO> {
  const liked = p.likes?.some((x: any) => x.userId === uid) ?? false;
  return { id: p.id, type: p.type, isReel: p.isReel, caption: localizedPostCaption(p, language), publishedAt: p.publishedAt?.toISOString() ?? null, likedByMe: liked, likesCount: p._count?.likes ?? 0, commentsCount: p._count?.comments ?? 0, following: p.creator.follows?.some((x: any) => x.userId === uid) ?? false, creator: { id: p.creator.id, slug: p.creator.slug, displayName: p.creator.displayName, bio: p.creator.profile?.bio ?? null, avatarUrl: channelAvatarUrl, coverUrl: null, verified: false, vipPriceStars: p.creator.vipOffers?.[0]?.priceStars ?? null, telegramTitle: p.creator.telegramChannel?.status === 'CONNECTED' ? p.creator.telegramChannel.title ?? null : null, telegramUsername: p.creator.telegramChannel?.status === 'CONNECTED' ? p.creator.telegramChannel.username ?? null : null, telegramDescription: p.creator.telegramChannel?.status === 'CONNECTED' ? p.creator.telegramChannel.description ?? null : null } , media: p.media.map((m: any) => {
    const readUrl = p.source === 'TELEGRAM_CHANNEL' ? miniAppMediaUrl(m.media.id, p.source, true) : imageUrl(m.media.id, m.media.kind === 'VIDEO' ? 'ORIGINAL' : 'FEED');
    return { id: m.media.id, kind: m.media.kind, mimeType: m.media.mimeType, width: m.media.width ?? null,
      height: m.media.height ?? null, aspectRatio: m.media.aspectRatio ?? null, blurHash: m.media.blurHash ?? null,
      readUrl, posterUrl: videoThumbnailUrl(m.media, readUrl) };
  }) };
}
const include = (uid: string) => ({ translations: { where: { language: 'en' }, orderBy: { updatedAt: 'desc' as const } }, media: { include: { media: true }, orderBy: { sortOrder: 'asc' as const } }, creator: { include: { profile: true, telegramChannel: { select: { status: true, title: true, username: true, description: true } }, follows: { where: { userId: uid } }, vipOffers: { where: { status: 'ACTIVE' as const }, take: 1 } } }, likes: { where: { userId: uid }, select: { userId: true } }, _count: { select: { likes: true, comments: { where: { status: 'VISIBLE' } } } } });

@Controller('feed')
export class FeedController {
  @Get('for-you') async forYou(@Headers() h: Record<string, string | undefined>, @Query('cursor') cursor?: string) {
    const uid = userId(h);
    const ranked = await queryForYou(uid, 50);
    const prefs = await prisma.userPreference.findMany({ where: { userId: uid }, select: { preferenceType: true, entityType: true, entityId: true } });
    const blocked = prefs.filter(x => x.preferenceType === 'DO_NOT_RECOMMEND_CREATOR' && x.entityType === 'CREATOR').map(x => x.entityId);
    const hidden = prefs.filter(x => x.preferenceType === 'NOT_INTERESTED' && (x.entityType === 'POST' || x.entityType === 'REEL')).map(x => x.entityId);
    const selected = await selectFeedPage(prisma, ranked.items.map(x => x.id), blocked, hidden, cursor);
    const ids = selected.slice(0, 12).map(x => x.id);
    // Recheck visibility while hydrating in case a post changed after ID selection.
    const rows = await prisma.post.findMany({
      where: { id: { in: ids }, status: 'PUBLISHED', creator: { profile: { status: 'APPROVED', isTestPersona: false } }, ...telegramMediaPost },
      include: include(uid),
    });
    const byId = new Map(rows.map(p => [p.id, p]));
    const page = ids.flatMap(id => { const post = byId.get(id); return post ? [post] : []; });
    const avatars = await connectedTelegramChannelAvatarUrls(page.map(x => x.creatorId), prisma);
    return { items: await Promise.all(page.map(x => postDto(x, uid, avatars.get(x.creatorId) ?? null, contentLanguage(h['accept-language'])))),
      nextCursor: selected.length > 12 ? encodeFeedPosition(selected[11]) : null, tab: 'for-you' };
  }
  @Get('following') async following(@Headers() h: Record<string, string | undefined>, @Query('cursor') cursor?: string) { const uid = userId(h); const rows = await prisma.post.findMany({ where: { status: 'PUBLISHED', creator: { profile: { status: 'APPROVED' }, follows: { some: { userId: uid } } }, ...telegramMediaPost }, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: 13, cursor: cursor ? { id: cursor } : undefined, skip: cursor ? 1 : 0, include: include(uid) }); const page=rows.slice(0,12); const avatars=await connectedTelegramChannelAvatarUrls(page.map(x => x.creatorId), prisma); return { items: await Promise.all(page.map(x => postDto(x, uid, avatars.get(x.creatorId) ?? null, contentLanguage(h["accept-language"])))), nextCursor: rows.length > 12 ? rows[11].id : null, tab: 'following' }; }
  @Get(':id') async one(@Headers() h: Record<string, string | undefined>, @Param('id') id: string) {
    const uid = userId(h);
    const post = await prisma.post.findFirst({where:{id,status:'PUBLISHED',creator:{profile:{status:'APPROVED'}},...telegramMediaPost},include:include(uid)});
    if (!post) throw new NotFoundException('post unavailable');
    const avatars = await connectedTelegramChannelAvatarUrls([post.creatorId], prisma);
    return postDto(post, uid, avatars.get(post.creatorId) ?? null, contentLanguage(h["accept-language"]));
  }
  @Post(':id/like') async like(@Headers() h: Record<string, string | undefined>, @Param('id') id: string) { const uid = userId(h); const post = await prisma.post.findFirst({ where: { id, status: 'PUBLISHED', creator: { profile: { status: 'APPROVED' } }, ...telegramMediaPost }, select: { id: true, creatorId: true } }); if (!post) throw new UnauthorizedException('post unavailable'); const existing = await prisma.postLike.findUnique({ where: { userId_postId: { userId: uid, postId: id } } }); await prisma.postLike.upsert({ where: { userId_postId: { userId: uid, postId: id } }, create: { userId: uid, postId: id }, update: {} }); if (!existing) { await prisma.productEvent.create({ data: { userId: uid, creatorId: post.creatorId, eventType: 'LIKE', entityType: 'POST', entityId: id, metadataJson: { source: 'feed' } } }); await notificationProvider.publish({ event: 'POST_LIKED', subscriberId: post.creatorId, actorUserId: uid, entityId: id, idempotencyKey: `like:${uid}:${id}` }).catch(() => undefined); } const likesCount = await prisma.postLike.count({ where: { postId: id } }); return { likedByMe: true, likesCount }; }
  @Delete(':id/like') async unlike(@Headers() h: Record<string, string | undefined>, @Param('id') id: string) { const uid = userId(h); await prisma.postLike.deleteMany({ where: { userId: uid, postId: id } }); const likesCount = await prisma.postLike.count({ where: { postId: id } }); return { likedByMe: false, likesCount }; }
}
