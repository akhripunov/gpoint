import { lockPost, ownerRemovedPost } from './owner-post-removal.js';
import { smartImportEnabled } from './smart-import-ai.js';
import { enqueueSmartImport, supportedMedia } from './smart-import-queue.js';
import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Body, Controller, Headers, Post, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ContentSanitizer, TelegramEntity } from './content-sanitizer.js';
import { mediaStorageFromEnv, mediaStorageForProvider } from './media-storage.js';
import { safetyProviderFromEnv } from './safety-provider.js';
import { HttpTranslationProvider } from './translation-provider.js';
import { inspectImage } from './media-metadata.js';
import { type SafetyClassification } from './content-safety-policy.js';

const prisma = new PrismaClient();
export interface ContentSafetyProvider { classify(input: { text: string; mimeTypes: string[]; imageBytes?: Buffer }): Promise<{ classification: SafetyClassification; reason?: string; provider?: string; providerVersion?: string; confidence?: number; failureReason?: string }> }
export interface TranslationProvider { translate(text: string, sourceLanguage?: string): Promise<{ text: string; provider: string }> }
export interface TelegramChannelPost { chat: { id: number | string; title?: string; username?: string }; message_id: number; date?: number; edit_date?: number; media_group_id?: string; video_note?: unknown; text?: string; caption?: string; entities?: TelegramEntity[]; caption_entities?: TelegramEntity[]; photo?: unknown[]; video?: { mime_type?: string }; document?: { mime_type?: string }; mediaBytesBase64?: string; mediaMimeType?: string; mediaFileSize?: number; mediaDownloadFailed?: boolean; }
export interface TelegramUpdate { channel_post?: TelegramChannelPost; edited_channel_post?: TelegramChannelPost }

export class DeterministicSafetyProvider implements ContentSafetyProvider {
  async classify(input: { text: string; mimeTypes: string[] }) { const value = input.text.toLowerCase(); if (value.includes('#explicit')) return { classification: 'EXPLICIT' as const, reason: 'explicit marker' }; if (value.includes('#erotic')) return { classification: 'EROTIC' as const, reason: 'erotic marker' }; if (value.includes('#uncertain')) return { classification: 'UNCERTAIN' as const, reason: 'uncertain marker' }; return { classification: 'SAFE' as const, reason: 'deterministic local policy' }; }
}
export class FallbackTranslationProvider implements TranslationProvider { async translate(text: string) { return { text, provider: 'fallback-untranslated' }; } }

export function sourceHash(text: string) { return createHash('sha256').update(text).digest('hex'); }
function messageText(m: TelegramChannelPost) { return m.caption ?? m.text ?? ''; }
function hasNoGpoint(text: string) { return /(^|\s)#nogpoint\b/i.test(text); }
export function isEligibleImport(text: string, paused = false) { return !paused && !hasNoGpoint(text); }

// Serialize the final write with disconnect, which updates the same channel row.
async function withConnectedChannel<T>(channel: { id: string; telegramChatId: string; connectedAt: Date | null }, write: (tx: any, current: any) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
    const current = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
    if (!current || current.status !== 'CONNECTED' || current.importPaused || current.telegramChatId !== channel.telegramChatId
      || current.connectedAt?.getTime() !== channel.connectedAt?.getTime()) return { status: 'IGNORED', reason: 'channel-not-connected' };
    return write(tx, current);
  });
}

export class TelegramIngestionService {
  constructor(private readonly safety: ContentSafetyProvider = safetyProviderFromEnv(), private readonly translation: TranslationProvider = new FallbackTranslationProvider(), private readonly sanitizer = new ContentSanitizer(), private readonly storage = mediaStorageFromEnv()) {}
  async ingest(update: TelegramUpdate) {
    const message = update.channel_post ?? update.edited_channel_post;
    if (!message) return { status: 'IGNORED', reason: 'unsupported-update' };
    if (smartImportEnabled()) return enqueueSmartImport(prisma, message, Boolean(update.edited_channel_post));
    // Legacy Telegram imports also require human approval during the pilot.

    const chatId = String(message.chat.id); const channel = await prisma.telegramChannel.findUnique({ where: { telegramChatId: chatId } });
    if (!channel || channel.status !== 'CONNECTED') return { status: 'IGNORED', reason: 'channel-not-connected' };
    // Hide an edited revision before downloading, classifying or uploading it.
    // A failed download or paused import must never leave the old approval active.
    if (update.edited_channel_post) {
      const editedAt = message.edit_date ? new Date(message.edit_date * 1000) : new Date();
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
        await tx.post.updateMany({ where: { telegramChannelId: channel.id, telegramSourceChatId: chatId,
          telegramMessageId: message.message_id, OR: [{ telegramEditedAt: null }, { telegramEditedAt: { lte: editedAt } }] },
          data: { status: 'HIDDEN', ingestStatus: 'ARCHIVED', publishedAt: null, telegramEditedAt: editedAt } });
      });
    }
    if (message.video_note) return { status: 'IGNORED', reason: 'unsupported-update' };
    if (channel.importPaused) return { status: 'IGNORED', reason: 'import-paused' };
    const raw = messageText(message); if (!isEligibleImport(raw)) { const existing = await prisma.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: chatId, telegramMessageId: message.message_id } }); await prisma.telegramChannel.update({ where: { id: channel.id }, data: { lastPostReceivedAt: new Date() } }); if (existing && update.edited_channel_post) { const sanitized = this.sanitizer.sanitize(raw, message.entities ?? message.caption_entities ?? []); return withConnectedChannel(channel, async tx => { await tx.postTranslation.deleteMany({ where: { postId: existing.id } }); await tx.post.update({ where: { id: existing.id }, data: { sourceText: raw || null, sanitizedText: sanitized.text || null, caption: sanitized.text || null, status: 'HIDDEN', ingestStatus: 'ARCHIVED', telegramEditedAt: new Date() } }); return { status: 'UPDATED', postId: existing.id, reason: 'ineligible-edit' }; }); } return { status: 'IGNORED', reason: 'ineligible' }; }
    const supported = supportedMedia(message);
    if (!supported) return { status: 'IGNORED', reason: 'media-required' };
    const existing = await prisma.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: chatId, telegramMessageId: message.message_id } });
    if (existing && !update.edited_channel_post) { await prisma.telegramChannel.update({ where: { id: channel.id }, data: { lastPostReceivedAt: new Date() } }); return { status: 'DUPLICATE', postId: existing.id }; }
    const sanitized = this.sanitizer.sanitize(raw, message.entities ?? message.caption_entities ?? []); const mediaTypes = [supported]; if (message.mediaDownloadFailed) { await prisma.telegramChannel.update({ where: { id: channel.id }, data: { lastPostReceivedAt: new Date(), lastError: 'Telegram Bot API media download failed or exceeded V1 limit' } }); return { status: 'FAILED', reason: 'telegram-media-download-failed' }; }
    if (!message.mediaBytesBase64)
      return { status: 'FAILED', reason: 'telegram-media-unavailable' };
    const uploadedBytes = message.mediaBytesBase64 ? Buffer.from(message.mediaBytesBase64, 'base64') : undefined; const safety = await this.safety.classify({ text: sanitized.text, mimeTypes: mediaTypes, imageBytes: uploadedBytes }); const sourceVersion = sourceHash(`${raw}\n${JSON.stringify(message.entities ?? message.caption_entities ?? [])}`); const translation = sanitized.text ? await this.translation.translate(sanitized.text) : null;
    const isEdit = !!update.edited_channel_post; const status = 'PENDING_MODERATION' as const; const publishedAt = null;
    let staged: { id: string; key: string; mimeType: string; kind: 'VIDEO'|'IMAGE'; size: number; metadata: object } | undefined;
    if (uploadedBytes) {
      const mimeType = message.mediaMimeType ?? supported;
      if (supported === 'image/jpeg' ? !mimeType.startsWith('image/') : mimeType !== 'video/mp4')
        return { status: 'FAILED', reason: 'media-type-mismatch' };
      if (!mimeType || !uploadedBytes.length || uploadedBytes.length > 20 * 1024 * 1024) return { status: 'FAILED', reason: 'media-limit-or-invalid' };
      const kind = mimeType.startsWith('video/') ? 'VIDEO' : 'IMAGE';
      const key = `telegram/${channel.id}/${chatId}/${message.message_id}/${randomUUID()}/${kind.toLowerCase()}`;
      try {
        const metadata = kind === 'IMAGE' ? await inspectImage(uploadedBytes) : {};
        const record = await prisma.mediaAsset.create({ data: { creatorId: channel.creatorId, kind,
          storageProvider: process.env.MEDIA_STORAGE_PROVIDER ?? 'local', storageKey: key, mimeType,
          fileSize: uploadedBytes.length, status: 'UPLOADING' } });
        await this.storage.putBytes(key, mimeType, uploadedBytes);
        staged = { id: record.id, key, mimeType, kind, size: uploadedBytes.length, metadata };
      } catch {
        // The durable UPLOADING record handles ambiguous storage acknowledgements.
        return { status: 'FAILED', reason: 'media-copy-failed' };
      }
    }
    if (!staged) return { status: 'FAILED', reason: 'telegram-media-unavailable' };
    const data = { creatorId: channel.creatorId, type: staged.kind, caption: sanitized.text || null, sanitizedText: sanitized.text || null, sourceText: raw || null, sourceLanguage: 'und', source: 'TELEGRAM_CHANNEL', telegramChannelId: channel.id, telegramSourceChatId: chatId, telegramSourceUsername: channel.username, telegramMessageId: message.message_id, telegramMediaGroupId: message.media_group_id ?? null, telegramPublishedAt: message.date ? new Date(message.date * 1000) : null, telegramEditedAt: message.edit_date ? new Date(message.edit_date * 1000) : (isEdit ? new Date() : null), safetyClassification: safety.classification, safetyReason: safety.reason ?? null, ingestStatus: 'PENDING_MODERATION', status, publishedAt };
    const result = await withConnectedChannel(channel, async (tx, current) => {
      const currentPost = await tx.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: chatId, telegramMessageId: message.message_id } });
      if (currentPost) {
        await lockPost(tx, currentPost.id);
        if (await ownerRemovedPost(tx, currentPost.id)) return { status: 'IGNORED', reason: 'owner-removed' };
      }
      if (currentPost && !isEdit) return { status: 'DUPLICATE', postId: currentPost.id };
      if (currentPost?.telegramEditedAt && (!isEdit || (message.edit_date && currentPost.telegramEditedAt.getTime() > message.edit_date * 1000))) return { status: 'IGNORED', reason: 'stale-edit' };
      const asset = staged ? await tx.mediaAsset.update({ where: { id: staged.id, status: 'UPLOADING' }, data: {
        status: 'READY', ...staged.metadata, ...(staged.kind === 'IMAGE' ? {
          safetyProvider: safety.provider ?? null, safetyConfidence: safety.confidence ?? null, safetyEvaluatedAt: new Date(), safetyFailureReason: safety.failureReason ?? null } : {}) } }) : null;
      const publicationData = { ...data, telegramPublicationMode: current.publicationMode };
      const post = currentPost ? await tx.post.update({ where: { id: currentPost.id }, data: publicationData }) : await tx.post.create({ data: publicationData });
      if (currentPost) {
        const old = await tx.postMedia.findMany({ where: { postId: post.id }, include: { media: true } });
        await tx.postMedia.deleteMany({ where: { postId: post.id } });
        for (const { media } of old) {
          if (!/^telegram\/[^/]+\/[^/]+\/\d+\/[a-f0-9-]{36}\/(image|video)$/.test(media.storageKey)) continue;
          const refs = await Promise.all([
            tx.postMedia.count({ where: { mediaAssetId: media.id } }),
            tx.creatorProfile.count({ where: { OR: [{ avatarMediaId: media.id }, { coverMediaId: media.id }] } }),
            tx.telegramChannel.count({ where: { avatarMediaId: media.id } }),
          ]);
          if (!refs.some(Boolean)) await tx.mediaAsset.update({ where: { id: media.id }, data: { status: 'DELETING' } });
        }
      }
      if (asset) await tx.postMedia.create({ data: { postId: post.id, mediaAssetId: asset.id, sortOrder: 0 } });
      if (translation) {
        await tx.postTranslation.deleteMany({ where: { postId: post.id } });
        await tx.postTranslation.create({ data: { postId: post.id, language: 'en', text: translation.text, provider: translation.provider, sourceHash: sourceVersion } });
      }
      await tx.telegramChannel.update({ where: { id: channel.id }, data: { lastPostReceivedAt: new Date(), lastSuccessfulIngestAt: new Date(), lastError: null } });
      return { status: currentPost ? 'UPDATED' : 'CREATED', postId: post.id, safety: safety.classification };
    });
    if (staged && !['CREATED','UPDATED'].includes(result.status))
      await prisma.mediaAsset.updateMany({ where: { id: staged.id, status: 'UPLOADING' }, data: { status: 'DELETING' } });
    return result;
  }

  async reprocessPendingPost(postId: string) {
    const existing = await prisma.post.findFirst({ where: { id: postId, source: 'TELEGRAM_CHANNEL', status: { in: ['PENDING', 'PENDING_MODERATION'] } }, include: { telegramChannel: true, media: { include: { media: true } } } });
    if (!existing?.telegramChannel || existing.telegramChannel.status !== 'CONNECTED') throw new BadRequestException('pending connected Telegram post not found');
    if (existing.safetyReason?.startsWith('smart-import-')) throw new BadRequestException('Smart import requires its complete verification pipeline');
    const media = existing.media.find((item: any) => item.media.status === 'READY' && ['IMAGE','VIDEO'].includes(item.media.kind));
    if (!media) throw new BadRequestException('Telegram post requires ready photo or video');
    const bytes = media ? await (media.media.storageProvider === (process.env.MEDIA_STORAGE_PROVIDER ?? 'local') ? this.storage : mediaStorageForProvider(media.media.storageProvider)).readBytes(media.media.storageKey) : undefined;
    const safety = await this.safety.classify({ text: existing.sanitizedText ?? existing.caption ?? '', mimeTypes: media ? [media.media.mimeType] : [], imageBytes: bytes });
    const status = 'PENDING_MODERATION' as const;
    const publishedAt = null;
    const result = await withConnectedChannel(existing.telegramChannel, async tx => {
      const changed = await tx.post.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt,
        status: { in: ['PENDING', 'PENDING_MODERATION'] } }, data: { status, ingestStatus: 'PENDING_MODERATION',
        safetyClassification: safety.classification, safetyReason: safety.reason ?? null, publishedAt } });
      if (!changed.count) return { status: 'IGNORED', reason: 'post-revision-changed' };
      if (media) await tx.mediaAsset.update({ where: { id: media.media.id }, data: { safetyProvider: safety.provider ?? null, safetyConfidence: safety.confidence ?? null, safetyEvaluatedAt: new Date(), safetyFailureReason: safety.failureReason ?? null } });
      await tx.telegramChannel.update({ where: { id: existing.telegramChannel!.id }, data: { lastSuccessfulIngestAt: new Date(), lastError: null } });
      return { status, safety: safety.classification, postId: existing.id };
    });
    return result;
  }
}

export const telegramIngestion = new TelegramIngestionService(safetyProviderFromEnv(), process.env.GPOINT_TRANSLATION_URL ? new HttpTranslationProvider(process.env.GPOINT_TRANSLATION_URL, process.env.GPOINT_TRANSLATION_API_KEY) : new FallbackTranslationProvider());
@Controller('internal/telegram') export class TelegramIngestionController {
  @Post('update') async update(@Headers() headers: Record<string, string | undefined>, @Body() body: TelegramUpdate) { const expected = process.env.TELEGRAM_WEBHOOK_SECRET; if (!expected || headers['x-telegram-webhook-secret'] !== expected) throw new UnauthorizedException(); return telegramIngestion.ingest(body); }
  @Post('reprocess-pending') async reprocessPending(@Headers() headers: Record<string, string | undefined>, @Body() body: { postId?: string }) { const expected = process.env.TELEGRAM_WEBHOOK_SECRET; if (!expected || headers['x-telegram-webhook-secret'] !== expected || !body.postId) throw new UnauthorizedException(); return telegramIngestion.reprocessPendingPost(body.postId); }
}
