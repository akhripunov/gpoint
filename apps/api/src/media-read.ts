import { isWebSession, resolveSession } from './session.js';
import { validMiniAppMediaToken } from './telegram-publication-visibility.js';
import { Controller, Get, NotFoundException, Param, Req, Res, StreamableFile } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { readFile } from 'node:fs/promises';
import { join, normalize, relative } from 'node:path';
import { validVideoThumbnail } from './media-thumbnail.js';
import { mediaStorageForProvider } from './media-storage.js';
import { connectedChannelAvatarFilter } from './telegram-channel-avatars.js';

const prisma = new PrismaClient();
const mediaRoot = process.env.GPOINT_MEDIA_ROOT ?? '/tmp/gpoint-media';

@Controller()
export class MediaReadController {
  @Get(['media/assets/:id', 'assets/:id'])
  async read(@Param('id') id: string, @Req() req: any, @Res({ passthrough: true }) res: any) {
    const asset = await prisma.mediaAsset.findUnique({ where: { id }, include: { postMedia: { include: { post: { include: { creator: { include: { profile: true, owners: true } } } } } } } });
    if (!asset) throw new NotFoundException('media not found');
    const session = resolveSession(req.headers?.authorization?.replace(/^Bearer\s+/i, ''));
    const isOwner = !!asset.postMedia.some((x: any) => x.post.creator.owners.some((o: any) => o.userId === session));
    // A legacy attachment must not expose an unreviewed Telegram revision
    // through another published post, profile or channel avatar.
    const pendingImport = asset.postMedia.some((x: any) => x.post.source === 'TELEGRAM_CHANNEL' && x.post.status !== 'PUBLISHED');
    const importedAsset = asset.storageKey.startsWith('telegram/') && !asset.storageKey.startsWith('telegram/channels/');
    const isPublicPost = !pendingImport && asset.postMedia.some((x: any) => (!importedAsset || x.post.source === 'TELEGRAM_CHANNEL')
      && x.post.status === 'PUBLISHED' && x.post.creator.profile?.status === 'APPROVED');
    const profile = await prisma.creatorProfile.findFirst({ where: { OR: [{ avatarMediaId: id }, { coverMediaId: id }] }, select: { creator: { select: { profile: { select: { status: true } } } } } });
    const webRestricted = asset.postMedia.some((x: any) => x.post.source === 'TELEGRAM_CHANNEL'
      && x.post.telegramPublicationMode !== 'MINI_APP_AND_WEB');
    // Raw media URLs are public. Restricted imports require an authenticated
    // Mini App capability or an owner/admin session, even if already published.
    const token = (req.query as { mini?: unknown } | undefined)?.mini;
    const bearer = req.headers?.authorization?.replace(/^Bearer\s+/i, '');
    const miniAccess = Boolean(session && !isWebSession(bearer)) || validMiniAppMediaToken(id, token);
    if (webRestricted && !miniAccess) throw new NotFoundException('media unavailable');
    const isPublicProfile = !webRestricted && !pendingImport && !importedAsset && profile?.creator.profile?.status === 'APPROVED';
    const isConnectedChannelAvatar = !pendingImport && !!await prisma.telegramChannel.findFirst({ where: connectedChannelAvatarFilter(id, asset.creatorId), select: { id: true } });
    const isAdmin = session ? !!await prisma.userRole.findUnique({ where: { userId_role: { userId: session, role: 'ADMIN' } } }) : false;
    if (asset.status !== 'READY' || (!isOwner && !isAdmin && !isPublicPost && !isPublicProfile && !isConnectedChannelAvatar)) throw new NotFoundException('media unavailable');
    const variant = (req.query as { variant?: unknown } | undefined)?.variant;
    if (variant !== undefined && variant !== 'thumbnail') throw new NotFoundException('media unavailable');
    const storageKey = variant === 'thumbnail'
      ? (asset.kind === 'VIDEO' ? validVideoThumbnail(asset.storageKey, asset.thumbnailStorageKey) : null)
      : asset.storageKey;
    if (!storageKey) throw new NotFoundException('media unavailable');
    const thumbnailType = /\.webp$/i.test(storageKey) ? 'image/webp' : /\.png$/i.test(storageKey) ? 'image/png' : 'image/jpeg';
    res.header('Cache-Control', 'private, no-store');
    if (asset.storageProvider === 'local') {
      const path = normalize(join(mediaRoot, storageKey));
      if (relative(mediaRoot, path).startsWith('..') || !relative(mediaRoot, path)) throw new NotFoundException('media unavailable');
      try { return new StreamableFile(await readFile(path), { type: variant === 'thumbnail' ? thumbnailType : asset.mimeType }); } catch { throw new NotFoundException('media unavailable'); }
    }
    res.header('Cache-Control', 'private, no-store');
    res.redirect(await mediaStorageForProvider(asset.storageProvider).getReadUrl(storageKey), 302);
    return;
  }
}
