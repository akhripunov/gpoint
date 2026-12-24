import { miniAppMediaUrl, viewerPostVisibility } from './telegram-publication-visibility.js';
import { isWebSession } from './session.js';
import { Controller, Get, Headers, Query } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { resolveSession } from './session.js';
import { diversifyCandidates } from './discovery-ranking.js';
import { localizedPostCaption, contentLanguage } from './post-localization.js';
import { videoThumbnailUrl } from './media-thumbnail.js';
import { connectedTelegramChannelAvatarUrls } from './telegram-channel-avatars.js';

const prisma = new PrismaClient();

@Controller('reels')
export class PersonalizedReelsController {
  @Get()
  async get(@Headers() h: Record<string, string | undefined>, @Query('cursor') cursor?: string) {
    const userId = resolveSession(h.authorization?.replace(/^Bearer\s+/i, ''));
    const prefs = userId ? await prisma.userPreference.findMany({
      where: { userId }, select: { preferenceType: true, entityType: true, entityId: true },
    }) : [];
    const blocked = prefs.filter(p => p.preferenceType === 'DO_NOT_RECOMMEND_CREATOR' && p.entityType === 'CREATOR').map(p => p.entityId);
    const hidden = prefs.filter(p => p.preferenceType === 'NOT_INTERESTED' && (p.entityType === 'REEL' || p.entityType === 'POST')).map(p => p.entityId);
    const rows = await prisma.post.findMany({
      where: {
        isReel: true, status: 'PUBLISHED', ...viewerPostVisibility(h.authorization), creator: { profile: { status: 'APPROVED', isTestPersona: false } },
        media: { some: { media: { kind: 'VIDEO', status: 'READY' } } },
        ...(hidden.length ? { id: { notIn: hidden } } : {}),
        ...(blocked.length ? { creatorId: { notIn: blocked } } : {}),
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: 13,
      cursor: cursor ? { id: cursor } : undefined, skip: cursor ? 1 : 0,
      include: {
        translations: true, media: { include: { media: true }, orderBy: { sortOrder: 'asc' } },
        likes: { where: { userId: userId ?? '' } },
        _count: { select: { likes: true, comments: { where: { status: 'VISIBLE' } } } },
        creator: { include: { profile: true, telegramChannel: { select: { status: true, title: true, username: true, description: true } },
          vipOffers: { where: { status: 'ACTIVE' }, take: 1 } } },
      },
    });
    // Keep the extra row for the next page, even when ranking changes the order.
    let ordered: any[] = rows.slice(0, 12);
    if (userId) {
      const events = await prisma.productEvent.findMany({
        where: { userId, creatorId: { in: ordered.map(p => p.creatorId) }, createdAt: { gte: new Date(Date.now() - 90 * 86400000) } },
        select: { creatorId: true, eventType: true, createdAt: true },
      });
      const scores = new Map<string, number>();
      for (const e of events) {
        if (!e.creatorId) continue;
        const age = (Date.now() - e.createdAt.getTime()) / 86400000;
        const weight = e.eventType === 'REEL_COMPLETE' ? 3 : e.eventType === 'FOLLOW_CREATOR' ? 4 : e.eventType === 'VIP_CTA_CLICK' ? 5 : e.eventType === 'REEL_START' ? 1 : 0;
        scores.set(e.creatorId, (scores.get(e.creatorId) ?? 0) + weight * Math.pow(.5, age / 14));
      }
      ordered = diversifyCandidates(ordered.sort((a, b) => (scores.get(b.creatorId) ?? 0) - (scores.get(a.creatorId) ?? 0) || a.id.localeCompare(b.id))
        .map(p => ({ ...p, score: scores.get(p.creatorId) ?? 0, tags: JSON.parse(p.creator.profile?.tagsJson ?? '[]') })));
    }
    const avatars = await connectedTelegramChannelAvatarUrls(ordered.map(p => p.creatorId), prisma);
    const items = await Promise.all(ordered.map(async p => ({
      id: p.id, type: p.type, isReel: true,
      caption: localizedPostCaption(p, contentLanguage(h['accept-language'])), publishedAt: p.publishedAt?.toISOString() ?? null,
      likesCount: p._count.likes, commentsCount: p._count.comments, likedByMe: p.likes.length > 0,
      media: p.media.filter((m: any) => m.media.creatorId === p.creatorId && m.media.status === 'READY').map((m: any) => ({
        id: m.media.id, kind: m.media.kind, mimeType: m.media.mimeType, width: m.media.width ?? null, height: m.media.height ?? null,
        aspectRatio: m.media.aspectRatio ?? null, blurHash: m.media.blurHash ?? null, durationMs: m.media.durationMs ?? null,
        readUrl: miniAppMediaUrl(m.media.id, p.source, !!userId && !isWebSession(h.authorization?.replace(/^Bearer\s+/i, ''))),
        posterUrl: videoThumbnailUrl(m.media, miniAppMediaUrl(m.media.id, p.source, !!userId && !isWebSession(h.authorization?.replace(/^Bearer\s+/i, '')))),
      })),
      creator: {
        id: p.creator.id, slug: p.creator.slug, displayName: p.creator.displayName, bio: p.creator.profile?.bio ?? null,
        avatarUrl: avatars.get(p.creatorId) ?? null, coverUrl: null, verified: false,
        vipPriceStars: p.creator.vipOffers[0]?.priceStars ?? null,
        vipOffer: p.creator.vipOffers[0] ? { id: p.creator.vipOffers[0].id, title: p.creator.vipOffers[0].title,
          description: p.creator.vipOffers[0].description, priceStars: p.creator.vipOffers[0].priceStars,
          billingLabel: p.creator.vipOffers[0].billingLabel } : undefined,
      },
    })));
    return { items, nextCursor: rows.length > 12 ? rows[11].id : null };
  }
}
