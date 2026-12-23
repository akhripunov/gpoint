import { CHANNEL_RIGHTS_VERSION, CONSENT_REQUEST, recordConnectionConsent, writeChannelRights } from './smart-import-consent.js';
import { createHash, randomInt } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, Patch, Post, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { resolveSession } from './session.js';
import { autoPublishVerifiedCreatorProfile } from './creator-publication-policy.js';
import { mediaStorageFromEnv } from './media-storage.js';
import { enqueueErosGenomeProvisioning, erosGenomeNameNeedsSync, erosGenomeProvisioningState, } from './eros-genome-provisioning.js';
import { reconcileTelegramChannelMetadata, type TelegramChannelMetadataSource } from './telegram-channel-metadata.js';
import { connectedChannelUpsertData } from './telegram-channel-write.js';
import { requestChannelDisconnect, retryPendingChannelLeaves } from './telegram-channel-disconnect.js';
import { channelSlug, shouldAssignFirstChannelSlug, uniqueChannelSlug } from './telegram-channel-slug.js';
import { lockCreatorChannelSlug } from './telegram-channel-slug-lock.js';
export { reconcileTelegramChannelMetadata } from './telegram-channel-metadata.js';

const prisma = new PrismaClient();
const storage = mediaStorageFromEnv();
const publicationModes = new Set(['MINI_APP_AND_WEB', 'MINI_APP_ONLY']);
const challengeLifetimeMs = 10 * 60_000;
export const telegramApiTimeoutMs = 8_000;
export const telegramPhotoDownloadTimeoutMs = 8_000;
export const telegramPhotoDownloadAttempts = 4;
const telegramPhotoMaxBytes = 10 * 1024 * 1024;
export const telegramChannelMetadataSyncIntervalMs = 15 * 60_000;
export const telegramChannelMetadataSyncTickMs = 60_000;
export const telegramChannelMetadataSyncBatchSize = 10;
export const telegramChannelMetadataSyncDelayMs = 250;
const userChannelAdministratorRights = { is_anonymous: false, can_manage_chat: true, can_delete_messages: false, can_manage_video_chats: false, can_restrict_members: false, can_promote_members: true, can_change_info: false, can_invite_users: false, can_post_stories: false, can_edit_stories: false, can_delete_stories: false, can_send_welcome_messages: false, can_post_messages: true } as const;
export function preparedChannelButton(requestId: number) { if (!Number.isInteger(requestId) || requestId < -2_147_483_648 || requestId > 2_147_483_647) throw new Error('request_id must be a signed 32-bit integer'); return { text: 'Select Telegram channel', request_chat: { request_id: requestId, chat_is_channel: true, request_title: true, request_username: true, request_photo: true, user_administrator_rights: userChannelAdministratorRights, bot_administrator_rights: { ...userChannelAdministratorRights, can_promote_members: false } } }; }
export function preparedButtonId(result: { id?: unknown }) { if (typeof result.id !== 'string' || result.id.length === 0) throw new Error('Telegram returned an invalid PreparedKeyboardButton'); return result.id; }
function userId(h: Record<string, string | undefined>) { const id = resolveSession(h.authorization?.replace(/^Bearer\s+/i, '')); if (!id) throw new UnauthorizedException(); return id; }
async function authenticated(h: Record<string, string | undefined>) { const id = userId(h); const user = await prisma.user.findUnique({ where: { id }, select: { id: true, telegramUserId: true } }); if (!user) throw new UnauthorizedException(); return { userId: id, user }; }
async function owned(h: Record<string, string | undefined>) { const { userId: id } = await authenticated(h); const owner = await prisma.creatorOwner.findFirst({ where: { userId: id }, select: { creatorId: true } }); if (!owner) throw new UnauthorizedException(); return { creatorId: owner.creatorId, userId: id }; }
function botToken() { const value = process.env.TELEGRAM_BOT_TOKEN; if (!value) throw new BadRequestException('Telegram bot is not configured'); return value; }
async function telegramApi<T>(method: string, body: Record<string, unknown>): Promise<T> { const startedAt = Date.now(); const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), telegramApiTimeoutMs); console.info('[Telegram] Bot API started', { method, startedAt: new Date(startedAt).toISOString() }); try { const response = await fetch(`https://api.telegram.org/bot${botToken()}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal }); const data = await response.json() as { ok?: boolean; result?: T; error_code?: number; description?: string }; console.info('[Telegram] Bot API finished', { method, finishedAt: new Date().toISOString(), latencyMs: Date.now() - startedAt, httpStatus: response.status, ok: data.ok === true }); if (!response.ok || !data.ok || data.result === undefined) { console.error('[Telegram] Bot API failure', { method, httpStatus: response.status, errorCode: data.error_code ?? null, description: data.description ?? null }); throw new BadRequestException(data.description ?? `Telegram ${method} failed`); } return data.result; } catch (error) { const timedOut = error instanceof DOMException && error.name === 'AbortError'; console.error('[Telegram] Bot API request failed', { method, finishedAt: new Date().toISOString(), latencyMs: Date.now() - startedAt, reason: timedOut ? 'TIMEOUT' : 'ERROR' }); if (timedOut) throw new BadRequestException(`Telegram ${method} timed out`); throw error; } finally { clearTimeout(timer); } }
type TelegramFileFetch = typeof fetch;
type TelegramSleep = (ms: number) => Promise<void>;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function downloadErrorCode(error: unknown) {
  const code = error && typeof error === 'object' && 'cause' in error && (error as { cause?: { code?: unknown } }).cause?.code;
  return typeof code === 'string' ? code : error instanceof Error ? error.name : 'UNKNOWN';
}
function isTransientDownloadError(error: unknown) {
  const code = downloadErrorCode(error);
  return code === 'AbortError' || /^(ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/.test(code);
}
function isAllowedTelegramImageContentType(value: string | null) {
  return !value || value === 'application/octet-stream' || value.startsWith('image/');
}
export async function downloadTelegramFile(filePath: string, token: string, fetchImpl: TelegramFileFetch = fetch, sleepImpl: TelegramSleep = sleep) {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= telegramPhotoDownloadAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), telegramPhotoDownloadTimeoutMs);
    let responseStatus: number | null = null;
    let responseContentType: string | null = null;
    let responseContentLength: number | null = null;
    try {
      const response = await fetchImpl(`https://api.telegram.org/file/bot${token}/${filePath}`, { signal: controller.signal });
      responseStatus = response.status;
      responseContentType = response.headers.get('content-type');
      const rawLength = response.headers.get('content-length');
      responseContentLength = rawLength ? Number(rawLength) : null;
      const retryableStatus = response.status === 429 || response.status >= 500;
      if (!response.ok) {
        lastError = new Error(`Telegram file HTTP ${response.status}`);
        if (!retryableStatus) throw new BadRequestException('Telegram channel photo download failed');
        throw lastError;
      }
      if (responseContentLength !== null && (!Number.isFinite(responseContentLength) || responseContentLength <= 0 || responseContentLength > telegramPhotoMaxBytes)) {
        throw new BadRequestException('Telegram channel photo is invalid');
      }
      if (!isAllowedTelegramImageContentType(responseContentType)) throw new BadRequestException('Telegram channel photo is invalid');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > telegramPhotoMaxBytes) throw new BadRequestException('Telegram channel photo is invalid');
      console.info('[Telegram] channel photo download succeeded', { attempt, httpStatus: responseStatus, contentType: responseContentType ?? 'UNKNOWN', contentLength: responseContentLength, bodyBytes: bytes.length });
      return bytes;
    } catch (error) {
      lastError = error;
      const retryable = (responseStatus === 429 || (responseStatus !== null && responseStatus >= 500)) || isTransientDownloadError(error);
      console.warn('[Telegram] channel photo download attempt failed', { attempt, httpStatus: responseStatus, errorClass: error instanceof BadRequestException ? 'HTTP_OR_VALIDATION' : downloadErrorCode(error), timeout: downloadErrorCode(error) === 'AbortError', contentType: responseContentType ?? 'UNKNOWN', contentLength: responseContentLength, retryable });
      if (!retryable || attempt === telegramPhotoDownloadAttempts) break;
      await sleepImpl(100 * 2 ** (attempt - 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new BadRequestException('Telegram channel photo download failed');
}
async function telegramPhotoBytes(fileId: string) {
  const file = await telegramApi<{ file_path?: string }>('getFile', { file_id: fileId });
  if (!file.file_path) throw new BadRequestException('Telegram channel photo path unavailable');
  try {
    return await downloadTelegramFile(file.file_path, botToken());
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    // Telegram file paths can expire. One bounded fresh getFile cycle is safe and
    // keeps a transient file-endpoint failure from breaking channel hydration.
    const refreshed = await telegramApi<{ file_path?: string }>('getFile', { file_id: fileId });
    if (!refreshed.file_path || refreshed.file_path === file.file_path) throw error;
    return downloadTelegramFile(refreshed.file_path, botToken(), fetch, sleep);
  }
}
async function uniqueSlug(tx: any, value: string, exceptCreatorId?: string) {
  const base = channelSlug(value);
  await lockCreatorChannelSlug(tx, base);
  return uniqueChannelSlug(value, async slug => {
    const existing = await tx.creator.findUnique({ where: { slug }, select: { id: true } });
    return Boolean(existing && existing.id !== exceptCreatorId);
  });
}
async function assignFirstChannelSlug(tx: any, creatorId: string, title: string, existingChannel?: { status?: string; connectedAt?: Date | null; disconnectedAt?: Date | null } | null) {
  const profile = await tx.creatorProfile.findUnique({ where: { creatorId }, select: { status: true, channelRegisteredAt: true } });
  if (!shouldAssignFirstChannelSlug(profile, existingChannel)) return;
  const slug = await uniqueSlug(tx, title, creatorId);
  await tx.creator.update({ where: { id: creatorId }, data: { slug } });
}
export function publicChannel(c: any) { if (!c) return null; return { id: c.id, title: c.title, username: c.username, description: c.description ?? null, status: c.status, disconnectPending: Boolean(c.leaveChatRequestedAt && !c.leaveChatConfirmedAt && c.status === 'DISCONNECTED'), avatarUrl: c.avatarMediaId ? `/media/assets/${encodeURIComponent(c.avatarMediaId)}` : null, publicationMode: c.publicationMode, importPaused: c.importPaused ?? false, connectedAt: c.connectedAt, disconnectedAt: c.disconnectedAt, lastPostReceivedAt: c.lastPostReceivedAt, lastSuccessfulIngestAt: c.lastSuccessfulIngestAt, lastError: c.lastError }; }
async function prepareChannelAvatar(creatorId: string, chatId: string, photo?: { big_file_id?: string; small_file_id?: string }) {
  const fileId = photo?.big_file_id ?? photo?.small_file_id;
  if (!fileId) return null;
  const bytes = await telegramPhotoBytes(fileId);
  const version = process.env.MEDIA_STORAGE_PROVIDER === 's3' ? createHash('sha256').update(bytes).digest('hex') + '.jpg' : 'avatar.jpg';
  const storageKey = `telegram/channels/${chatId}/${version}`;
  if (process.env.MEDIA_STORAGE_PROVIDER === 's3') await storage.putBytes(storageKey, 'image/jpeg', bytes);
  else { try { await storage.putBytes(storageKey, 'image/jpeg', bytes); } catch { await storage.delete(storageKey).catch(() => undefined); await storage.putBytes(storageKey, 'image/jpeg', bytes); } }
  return { storageKey, fileSize: bytes.length };
}
async function attachChannelAvatar(tx: any, creatorId: string, avatar: { storageKey: string; fileSize: number } | null, existingAvatarMediaId?: string | null) {
  if (!avatar) return existingAvatarMediaId ?? null;
  const existing = await tx.mediaAsset.findFirst({ where: { creatorId, storageKey: avatar.storageKey, storageProvider: process.env.MEDIA_STORAGE_PROVIDER ?? 'local' } });
  if (existing) {
    await tx.mediaAsset.update({ where: { id: existing.id }, data: { fileSize: avatar.fileSize, mimeType: 'image/jpeg', status: 'READY' } });
    return existing.id;
  }
  const created = await tx.mediaAsset.create({ data: { creatorId, kind: 'IMAGE', storageProvider: process.env.MEDIA_STORAGE_PROVIDER ?? 'local', storageKey: avatar.storageKey, mimeType: 'image/jpeg', fileSize: avatar.fileSize, status: 'READY' } });
  return created.id;
}
async function hydrateConnectedChannelAvatar(channel: any) {
  if (!channel || channel.status !== 'CONNECTED') return channel;
  if (channel.avatarMediaId) {
    if (process.env.MEDIA_STORAGE_PROVIDER !== 's3') return channel;
    const previous = await prisma.mediaAsset.findFirst({ where: { id: channel.avatarMediaId, creatorId: channel.creatorId }, select: { storageProvider: true, status: true } });
    if (previous?.storageProvider === 's3' && previous.status === 'READY') return channel;
  }
  try {
    const chat = await telegramApi<{ photo?: { big_file_id?: string; small_file_id?: string } }>('getChat', { chat_id: channel.telegramChatId });
    const avatar = await prepareChannelAvatar(channel.creatorId, channel.telegramChatId, chat.photo);
    if (!avatar) return channel;
    const avatarMediaId = await prisma.$transaction(async tx => {
      const mediaId = await attachChannelAvatar(tx, channel.creatorId, avatar, null);
      await tx.telegramChannel.update({ where: { id: channel.id }, data: { avatarMediaId: mediaId } });
      return mediaId;
    });
    return { ...channel, avatarMediaId };
  } catch (error) {
    console.warn('[GPoint] connected channel avatar hydration failed', { reason: error instanceof Error ? error.message : 'UNKNOWN' });
    return channel;
  }
}
type TelegramFullChat = TelegramChannelMetadataSource & { photo?: TelegramChannelMetadataSource['photo'] & { big_file_id?: string; small_file_id?: string } };
let metadataSyncTimer: ReturnType<typeof setInterval> | null = null;
let metadataSyncTickRunning = false;

/** Refresh one stable chat identity from Telegram. Called by the bounded API-process reconciliation tick. */
export async function refreshConnectedTelegramChannelMetadata(channelId: string) {
  const channelDelegate = prisma.telegramChannel as any;
  const channel = await channelDelegate.findUnique({
    where: { id: channelId },
    include: { creator: { include: { profile: true } } },
  });
  if (!channel || channel.status !== 'CONNECTED') return false;

  const claimedAt = new Date();
  const claim = await channelDelegate.updateMany({
    where: { id: channel.id, status: 'CONNECTED', lastTelegramMetadataSyncAttemptAt: channel.lastTelegramMetadataSyncAttemptAt ?? null },
    data: { lastTelegramMetadataSyncAttemptAt: claimedAt },
  });
  if (claim.count !== 1) return false;

  try {
    const chat = await telegramApi<TelegramFullChat>('getChat', { chat_id: channel.telegramChatId });
    const metadata = reconcileTelegramChannelMetadata(channel, chat, channel.creator);
    const nextPhotoId = metadata.channel.photoFileUniqueId;
    const currentAvatarAsset = channel.avatarMediaId
      ? await prisma.mediaAsset.findFirst({ where: { id: channel.avatarMediaId, creatorId: channel.creatorId }, select: { status: true } })
      : null;
    let avatar = null;
    if (!chat.photo) {
      // The channel removed its Telegram photo. Keep the old asset for history, but stop serving it as current metadata.
      avatar = null;
    } else if (nextPhotoId !== (channel.photoFileUniqueId ?? null) || currentAvatarAsset?.status !== 'READY') {
      avatar = await prepareChannelAvatar(channel.creatorId, channel.telegramChatId, chat.photo);
    }

    const updated = await prisma.$transaction(async tx => {
      const txChannels = tx.telegramChannel as any;
      await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
      const current = await txChannels.findFirst({
        where: { id: channel.id, status: 'CONNECTED', lastTelegramMetadataSyncAttemptAt: claimedAt },
        include: { creator: { include: { profile: true } } },
      });
      if (!current) return false;

      let avatarMediaId = current.avatarMediaId ?? null;
      if (!chat.photo) avatarMediaId = null;
      else if (avatar) avatarMediaId = await attachChannelAvatar(tx, current.creatorId, avatar, current.avatarMediaId);

      const appliedAt = new Date();
      await txChannels.update({
        where: { id: current.id },
        data: { ...metadata.channel, avatarMediaId, lastTelegramMetadataSyncAt: appliedAt },
      });
      if (metadata.channel.title && current.creator.displayName !== metadata.channel.title) {
        await tx.creator.update({ where: { id: current.creatorId }, data: { displayName: metadata.channel.title } });
        await enqueueErosGenomeProvisioning(tx, current.creatorId, true);
      } else if (current.creator.profile?.erosGenomeId && erosGenomeNameNeedsSync(current.creator.profile.personaGenomeJson, current.creator.displayName)) {
        const pending = await tx.erosGenomeProvisioningJob.findUnique({ where: { creatorId: current.creatorId }, select: { creatorId: true } });
        if (!pending) await enqueueErosGenomeProvisioning(tx, current.creatorId, true);
      }
      if (current.description !== null && current.description !== undefined && current.creator.profile?.bio === current.description) {
        await tx.creatorProfile.update({ where: { creatorId: current.creatorId }, data: { bio: metadata.channel.description ?? '' } });
      }
      return true;
    });
    return updated;
  } catch (error) {
    console.warn('[GPoint] Telegram channel metadata refresh failed', { reason: error instanceof Error ? error.name : 'UNKNOWN' });
    return false;
  }
}

export async function runTelegramChannelMetadataSyncTick() {
  if (metadataSyncTickRunning) return { status: 'ALREADY_RUNNING', attempted: 0 };
  metadataSyncTickRunning = true;
  let attempted = 0;
  try {
    const cutoff = new Date(Date.now() - telegramChannelMetadataSyncIntervalMs);
    const channels = await (prisma.telegramChannel as any).findMany({
      where: { status: 'CONNECTED', OR: [{ lastTelegramMetadataSyncAttemptAt: null }, { lastTelegramMetadataSyncAttemptAt: { lte: cutoff } }] },
      orderBy: [{ lastTelegramMetadataSyncAttemptAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      take: telegramChannelMetadataSyncBatchSize,
      select: { id: true },
    });
    for (const channel of channels) {
      attempted += 1;
      await refreshConnectedTelegramChannelMetadata(channel.id);
      await sleep(telegramChannelMetadataSyncDelayMs);
    }
    return { status: 'COMPLETE', attempted };
  } finally {
    metadataSyncTickRunning = false;
  }
}

export function startTelegramChannelMetadataSync() {
  if (metadataSyncTimer) return;
  const retryLeaves = () => { void retryPendingChannelLeaves(telegramApi, prisma).catch(() => console.warn('[GPoint] channel leave retry failed')); };
  retryLeaves();
  setInterval(retryLeaves, 30_000).unref?.();
  metadataSyncTimer = setInterval(() => { void runTelegramChannelMetadataSyncTick().catch(error => console.warn('[GPoint] Telegram channel metadata tick failed', { reason: error instanceof Error ? error.name : 'UNKNOWN' })); }, telegramChannelMetadataSyncTickMs);
  metadataSyncTimer.unref?.();
}
export function userIsChannelAdmin(member: { status: string; can_manage_chat?: boolean; can_post_messages?: boolean; can_promote_members?: boolean }) { return member.status === 'creator' || (member.status === 'administrator' && (member.can_manage_chat === true || member.can_post_messages === true)); }
export function botCanPost(member: { status: string; can_post_messages?: boolean } | null) { return !!member && (member.status === 'administrator' || member.status === 'creator') && member.can_post_messages === true; }
type ChannelVerificationApi = <T>(method: string, body: Record<string, unknown>) => Promise<T>;
class ChannelConnectionConflict extends BadRequestException {}
export async function verifyExistingChannelAccess(chatId: string, userId: string, api: ChannelVerificationApi) {
  const chat = await api<{ id: number | string; type: string }>('getChat', { chat_id: chatId });
  if (chat.type !== 'channel' || chat.id.toString() !== chatId) throw new BadRequestException('Channel could not be verified');
  const user = await api<{ status: string }>('getChatMember', { chat_id: chatId, user_id: userId });
  if (user.status !== 'creator' && user.status !== 'administrator') throw new UnauthorizedException('Channel access could not be verified');
  const bot = await api<{ id: number }>('getMe', {});
  const member = await api<{ status: string; can_post_messages?: boolean }>('getChatMember', { chat_id: chatId, user_id: bot.id });
  if (!botCanPost(member)) throw new BadRequestException('Channel bot access could not be verified');
  return { status: 'CONNECTED' as const };
}
async function optionalBotMember(chatId: string, botId: number) { try { return await telegramApi<{ status: string; can_post_messages?: boolean }>('getChatMember', { chat_id: chatId, user_id: botId }); } catch (error) { const message = error instanceof Error ? error.message : String(error); if (/not found|not a member|chat member|USER_NOT_PARTICIPANT|user not found|member not found/i.test(message)) return null; throw error; } }
async function ensurePendingChannel(_challenge: any, _chat: { title?: string }, _shared: { title?: string }, _state: 'WAITING_FOR_BOT' | 'WAITING_FOR_BOT_RIGHTS') {
  // Selection may arrive before Telegram finishes applying administrator rights.
  // Keep the existing connection untouched and let the existing challenge retry.
  return { status: 'VERIFYING' as const, channel: null, reason: _state === 'WAITING_FOR_BOT_RIGHTS' ? 'BOT_RIGHTS' : 'BOT_MISSING', message: _state === 'WAITING_FOR_BOT_RIGHTS'
    ? 'Grant GPoint permission to post in the channel.' : 'Waiting for Telegram to confirm bot membership.' };
}

async function reconcileCreatorChannelConnection(challenge: any, senderId: string, chatId: string, shared: { title?: string; username?: string; description?: string }) {
  const chat = await telegramApi<TelegramFullChat>('getChat', { chat_id: chatId });
  if (chat.type !== 'channel' || chat.id.toString() !== chatId) throw new BadRequestException('selected chat is not a channel');
  const userMember = await telegramApi<{ status: string; can_manage_chat?: boolean; can_post_messages?: boolean; can_promote_members?: boolean }>('getChatMember', { chat_id: chatId, user_id: senderId });
  if (userMember.status !== 'creator' && userMember.status !== 'administrator') throw new UnauthorizedException('selected Telegram user is not a channel administrator');
  if (challenge.preparedButtonId && userMember.status !== 'creator' && (!userMember.can_promote_members || !userMember.can_post_messages)) throw new UnauthorizedException('Channel administrator permissions required');
  const currentOwner = await prisma.creatorOwner.findFirst({ where: { userId: challenge.userId }, select: { creatorId: true } });
  const existing = await prisma.telegramChannel.findUnique({ where: { telegramChatId: chatId } });
  if (existing && (!currentOwner || existing.creatorId !== currentOwner.creatorId)) throw new ChannelConnectionConflict('Channel unavailable');
  const bot = await telegramApi<{ id: number }>('getMe', {});
  const botMember = await optionalBotMember(chatId, bot.id);
  // The trusted event or explicit recovery request already binds the challenge.
  // Reconciliation cannot change that channel identity.
  if (!botMember) return ensurePendingChannel(challenge, chat, shared, 'WAITING_FOR_BOT');
  if (!botCanPost(botMember)) return ensurePendingChannel(challenge, chat, shared, 'WAITING_FOR_BOT_RIGHTS');
  // Polling and the membership handler can verify the same first connection concurrently.
  // Reserve the existing/new owner under the same per-user lock, before fetching media.
  const creatorId = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${challenge.userId} FOR UPDATE`;
    const fresh = await tx.telegramConnectionChallenge.findUnique({ where: { id: challenge.id } });
    if (!fresh || fresh.telegramChatId !== chatId || fresh.expiresAt <= new Date()) throw new BadRequestException('Channel connection expired or changed');
    const owner = await tx.creatorOwner.findFirst({ where: { userId: challenge.userId }, select: { creatorId: true } });
    if (owner) return owner.creatorId;
    if (fresh.usedAt) throw new BadRequestException('Channel connection already completed');
    const channelTitle = chat.title ?? shared.title ?? 'Telegram Creator';
    const slug = await uniqueSlug(tx, channelTitle);
    return (await tx.creator.create({ data: { displayName: channelTitle, slug, profile: { create: { bio: chat.description ?? shared.description ?? '', tagsJson: '[]', status: 'DRAFT' } }, owners: { create: { userId: challenge.userId } } } })).id;
  });
  const avatar = await prepareChannelAvatar(creatorId, chatId, chat.photo);
  const connected = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${challenge.userId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "Creator" WHERE "id" = ${creatorId} FOR UPDATE`;
    const completedAt = new Date();
    const currentChannel = await tx.telegramChannel.findUnique({ where: { creatorId } });
    const fresh = await tx.telegramConnectionChallenge.findUnique({ where: { id: challenge.id } });
    if (!fresh || fresh.telegramChatId !== chatId || fresh.expiresAt <= completedAt) throw new BadRequestException('Channel connection expired or changed');
    if (fresh.usedAt) {
      if (currentChannel?.status === 'CONNECTED' && currentChannel.telegramChatId === chatId) return currentChannel;
      throw new BadRequestException('Channel connection already completed');
    }
    // Do not allow a delayed verification to undo a later disconnect.
    if (currentChannel?.disconnectedAt && currentChannel.disconnectedAt > fresh.createdAt) throw new BadRequestException('Channel was disconnected after this connection attempt');
    await tx.telegramConnectionChallenge.update({ where: { id: challenge.id }, data: { usedAt: completedAt } });
    await tx.creatorChannelInstallAttempt.updateMany({ where: { id: challenge.id, gpointUserId: challenge.userId }, data: { state: 'CONNECTED', completedAt } });
    if (currentChannel?.leaveChatRequestedAt && !currentChannel.leaveChatConfirmedAt) throw new BadRequestException('Channel disconnect is still pending');
    if (currentChannel?.status === 'CONNECTED' && currentChannel.telegramChatId !== chatId) throw new BadRequestException('Disconnect the current channel first');
    await assignFirstChannelSlug(tx, creatorId, chat.title ?? shared.title ?? 'Telegram Creator', currentChannel);
    const avatarMediaId = await attachChannelAvatar(tx, creatorId, avatar, currentChannel?.telegramChatId === chatId ? currentChannel.avatarMediaId : null);
    const channelData = { telegramChatId: chatId, title: chat.title ?? shared.title, username: chat.username ?? shared.username, description: chat.description ?? null, photoFileUniqueId: chat.photo?.big_file_unique_id ?? chat.photo?.small_file_unique_id ?? null, avatarMediaId, lastTelegramMetadataSyncAt: completedAt, lastTelegramMetadataSyncAttemptAt: completedAt, status: 'CONNECTED', connectedAt: completedAt, disconnectedAt: null, leaveChatRequestedAt: null, leaveChatConfirmedAt: null, leaveChatLeaseUntil: null, lastError: null };
    const channel = await (tx.telegramChannel as any).upsert({ where: { creatorId }, ...connectedChannelUpsertData(creatorId, channelData) });
    await recordConnectionConsent(tx, challenge.userId, challenge.id, channel);
    await tx.creatorProfile.updateMany({ where: { creatorId, channelRegisteredAt: null }, data: { channelRegisteredAt: completedAt } });
    await autoPublishVerifiedCreatorProfile(tx, { creatorId, userId: challenge.userId, telegramChannelId: channel.id, telegramChatId: chatId, verifiedAt: completedAt });
    if (!currentChannel || !currentChannel.connectedAt && !currentChannel.leaveChatRequestedAt) await enqueueErosGenomeProvisioning(tx, creatorId);
    return channel;
  });
  const erosProvisioning = await erosGenomeProvisioningState(prisma as any, creatorId);
  return { status: 'CONNECTED', erosProvisioning, channel: publicChannel(connected) };
}

async function prepareNativeChannelSelection(userId: string, telegramUserId: bigint, resumeWaitingAttempt: boolean) {
  const now = new Date();
  const telegramId = Number(telegramUserId);
  if (!Number.isSafeInteger(telegramId) || telegramId <= 0) throw new BadRequestException('Invalid Telegram account');
  let challenge: any = null;
  if (resumeWaitingAttempt) {
    const attempt = await prisma.creatorChannelInstallAttempt.findFirst({
      where: { gpointUserId: userId, state: 'WAITING_FOR_TELEGRAM', expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (attempt) challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: attempt.id } });
  }
  if (!challenge || challenge.usedAt || challenge.expiresAt.getTime() <= Date.now()) {
    challenge = await prisma.telegramConnectionChallenge.create({
      data: { requestId: randomInt(1, 2_147_483_647), userId, expiresAt: new Date(Date.now() + challengeLifetimeMs) },
    });
  }
  if (!challenge.preparedButtonId) {
    const requestId = randomInt(1, 2_147_483_647);
    const prepared = preparedButtonId(await telegramApi<{ id?: unknown }>('savePreparedKeyboardButton', {
      user_id: telegramId,
      button: preparedChannelButton(requestId),
    }));
    challenge = await prisma.telegramConnectionChallenge.update({
      where: { id: challenge.id },
      data: { requestId, preparedButtonId: prepared, expiresAt: new Date(Date.now() + challengeLifetimeMs) },
    });
  }
  if (resumeWaitingAttempt) {
    await prisma.creatorChannelInstallAttempt.upsert({
      where: { id: challenge.id },
      create: { id: challenge.id, gpointUserId: userId, telegramUserId, state: 'WAITING_FOR_TELEGRAM', expiresAt: challenge.expiresAt },
      update: { telegramUserId, state: 'WAITING_FOR_TELEGRAM', expiresAt: challenge.expiresAt, completedAt: null },
    });
  }
  return { challengeId: challenge.id, requestId: challenge.preparedButtonId, expiresAt: challenge.expiresAt, supported: true };
}

export function creatorAgreementConfig(env: NodeJS.ProcessEnv = process.env) {
  const version = env.GPOINT_CREATOR_AGREEMENT_VERSION?.trim();
  try {
    const url = new URL(env.GPOINT_CREATOR_AGREEMENT_URL ?? '');
    if (!version || version.length > 100 || url.protocol !== 'https:' || url.username || url.password) return null;
    return { version, url: url.href };
  } catch { return null; }
}

// Re-entry may only continue a connection the user explicitly authorized.
async function hasAutomaticConnectionConsent(tx: any, userId: string, challengeId: string) {
  const consent = await tx.productEvent.findFirst({ where: {
    userId, eventType: CONSENT_REQUEST, entityType: 'TELEGRAM_CHALLENGE', entityId: challengeId,
  } });
  if (consent?.metadataJson?.version !== CHANNEL_RIGHTS_VERSION) return false;
  const agreement = creatorAgreementConfig();
  if (!agreement) return true;
  const acceptance = await tx.creatorAgreementAcceptance.findUnique({ where: { userId_version: { userId, version: agreement.version } } });
  return acceptance?.documentUrl === agreement.url;
}

@Controller('creator/channel')
export class TelegramConnectionController {
  @Get('agreement')
  async agreement(@Headers() h: Record<string, string | undefined>) {
    await authenticated(h);
    return { agreement: creatorAgreementConfig() };
  }

  @Get('pending')
  async pending(@Headers() h: Record<string, string | undefined>) {
    const { userId: id, user } = await authenticated(h);
    const attempt = await prisma.creatorChannelInstallAttempt.findFirst({
      where: { gpointUserId: id, telegramUserId: user.telegramUserId, state: 'WAITING_FOR_TELEGRAM' },
      orderBy: { createdAt: 'desc' },
    });
    if (!attempt) return { status: 'NONE' };
    const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: attempt.id } });
    if (!challenge || challenge.userId !== id || challenge.preparedButtonId || challenge.usedAt) return { status: 'NONE' };
    if (!challenge.telegramChatId) return challenge.expiresAt > new Date()
      ? { status: 'WAITING_FOR_CHANNEL', challengeId: challenge.id } : { status: 'NONE' };
    const evidence = await prisma.telegramChannelInstallEvidence.findFirst({
      where: { actorTelegramUserId: user.telegramUserId, telegramChatId: challenge.telegramChatId,
        chatType: 'channel', newBotStatus: 'administrator', attemptId: attempt.id, attempt: { gpointUserId: id } },
      orderBy: { receivedAt: 'desc' },
    });
    if (!evidence) return { status: 'NONE' };
    const owner = await prisma.creatorOwner.findFirst({ where: { userId: id }, select: { creatorId: true } });
    const channel = owner ? await prisma.telegramChannel.findUnique({ where: { creatorId: owner.creatorId } }) : null;
    if (channel?.status === 'CONNECTED' || (channel?.disconnectedAt && channel.disconnectedAt >= challenge.createdAt)) return { status: 'NONE' };
    return { status: challenge.expiresAt > new Date() ? 'VERIFYING' : 'RECOVERABLE', challengeId: challenge.id,
      canAutoResume: await hasAutomaticConnectionConsent(prisma, id, challenge.id) };
  }

  @Post('start')
  async startChannel(@Headers() h: Record<string, string | undefined>, @Body() body: { agreementVersion?: unknown; accepted?: unknown; importConsentVersion?: unknown; recoverPrevious?: unknown; resumeAttemptId?: unknown; autoResume?: unknown } = {}) {
    const { userId: id, user } = await authenticated(h); if (user.telegramUserId <= 0n) throw new BadRequestException('A real Telegram account is required for channel selection');
    if (body.autoResume === true && (body.agreementVersion !== undefined || body.accepted !== undefined || body.importConsentVersion !== undefined)) throw new BadRequestException('Invalid automatic connection');
    const agreement = creatorAgreementConfig();
    if (agreement && body.accepted === true && body.agreementVersion === agreement.version) {
      const acceptance = await prisma.creatorAgreementAcceptance.upsert({ where: { userId_version: { userId: id, version: agreement.version } },
        create: { userId: id, version: agreement.version, documentUrl: agreement.url }, update: {} });
      if (acceptance.documentUrl !== agreement.url) throw new BadRequestException('Creator agreement version must change when its URL changes');
    }
    // Serialize competing starts for the same account. Explicit recovery
    // binds only its own previously connected channel; regular selection stays unbound.
    return prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
      const owner = await tx.creatorOwner.findFirst({ where: { userId: id }, select: { creatorId: true } });
      const previous = owner ? await tx.telegramChannel.findUnique({ where: { creatorId: owner.creatorId } }) : null;
      if (previous?.status === 'CONNECTED') return { status: 'CONNECTED' };
      if (previous?.leaveChatRequestedAt && !previous.leaveChatConfirmedAt) throw new BadRequestException('Channel disconnect is still pending');
      const recover = body.recoverPrevious === true;
      if (recover && (!previous || previous.status !== 'DISCONNECTED' || !previous.telegramChatId)) throw new BadRequestException('Previous channel recovery unavailable');
      const now = new Date();
      // An expired attempt can be resumed only with its original, actor-bound evidence.
      if (body.resumeAttemptId !== undefined && (typeof body.resumeAttemptId !== 'string' || recover)) throw new BadRequestException('Invalid connection attempt');
      if (body.autoResume === true && (typeof body.resumeAttemptId !== 'string' || body.importConsentVersion !== undefined || body.accepted !== undefined)) throw new BadRequestException('Invalid automatic connection');
      const resume = typeof body.resumeAttemptId === 'string' ? await tx.creatorChannelInstallAttempt.findFirst({
        where: { id: body.resumeAttemptId, gpointUserId: id, telegramUserId: user.telegramUserId, state: 'WAITING_FOR_TELEGRAM' },
      }) : null;
      const resumedChallenge = resume ? await tx.telegramConnectionChallenge.findUnique({ where: { id: resume.id } }) : null;
      if (body.resumeAttemptId !== undefined && (!resumedChallenge || resumedChallenge.userId !== id || resumedChallenge.preparedButtonId || resumedChallenge.usedAt || !resumedChallenge.telegramChatId
        || (previous?.disconnectedAt && previous.disconnectedAt >= resumedChallenge.createdAt))) throw new BadRequestException('Connection attempt cannot be resumed');
      if (resumedChallenge) {
        if (body.autoResume === true && !await hasAutomaticConnectionConsent(tx, id, resumedChallenge.id)) throw new BadRequestException('Connection consent unavailable');
        const proof = await tx.telegramChannelInstallEvidence.findFirst({ where: {
          actorTelegramUserId: user.telegramUserId, telegramChatId: resumedChallenge.telegramChatId!, chatType: 'channel',
          newBotStatus: 'administrator', attemptId: resumedChallenge.id, attempt: { gpointUserId: id },
        }, orderBy: { receivedAt: 'desc' } });
        if (!proof) throw new BadRequestException('Connection evidence unavailable');
        const latest = await tx.creatorChannelInstallAttempt.findFirst({ where: { gpointUserId: id, state: 'WAITING_FOR_TELEGRAM' }, orderBy: { createdAt: 'desc' } });
        if (latest?.id !== resume?.id) throw new BadRequestException('Connection attempt superseded');
        if (previous?.status === 'CONNECTED' && previous.telegramChatId !== resumedChallenge.telegramChatId) throw new BadRequestException('Disconnect the current channel first');
      }
      const chatId = recover ? previous!.telegramChatId : resumedChallenge?.telegramChatId ?? null;
      if (resumedChallenge && resumedChallenge.expiresAt <= now) {
        // Renew the same actor-bound attempt so its Telegram evidence remains linked.
        const expiresAt = new Date(now.getTime() + challengeLifetimeMs);
        await tx.telegramConnectionChallenge.update({ where: { id: resumedChallenge.id }, data: { expiresAt } });
        await tx.creatorChannelInstallAttempt.update({ where: { id: resumedChallenge.id }, data: { expiresAt } });
      }
      const active = await tx.telegramConnectionChallenge.findFirst({
        where: { userId: id, preparedButtonId: null, usedAt: null, telegramChatId: chatId, expiresAt: { gt: now },
          ...(previous?.disconnectedAt ? { createdAt: { gte: previous.disconnectedAt } } : {}) },
        orderBy: { createdAt: 'desc' },
      });
      const challenge = resumedChallenge ? await tx.telegramConnectionChallenge.findUniqueOrThrow({ where: { id: resumedChallenge.id } })
        : active ?? await tx.telegramConnectionChallenge.create({ data: { requestId: randomInt(1, 2_147_483_647), userId: id, telegramChatId: chatId, expiresAt: new Date(now.getTime() + challengeLifetimeMs) } });
      if (body.importConsentVersion === CHANNEL_RIGHTS_VERSION) {
        const existing = await tx.productEvent.findFirst({ where: { userId: id, eventType: CONSENT_REQUEST, entityType: 'TELEGRAM_CHALLENGE', entityId: challenge.id } });
        if (!existing) await tx.productEvent.create({ data: { userId: id, eventType: CONSENT_REQUEST, entityType: 'TELEGRAM_CHALLENGE', entityId: challenge.id, metadataJson: { version: CHANNEL_RIGHTS_VERSION } } });
      }
      // A newer explicit selection supersedes all other unused startchannel attempts.
      const superseded = await tx.telegramConnectionChallenge.findMany({ where: { userId: id, id: { not: challenge.id }, preparedButtonId: null, usedAt: null, expiresAt: { gt: now } }, select: { id: true } });
      if (superseded.length) {
        const ids = superseded.map(row => row.id);
        await tx.telegramConnectionChallenge.updateMany({ where: { id: { in: ids }, usedAt: null }, data: { expiresAt: now } });
        await tx.creatorChannelInstallAttempt.updateMany({ where: { id: { in: ids }, state: 'WAITING_FOR_TELEGRAM' }, data: { expiresAt: now } });
      }
      await tx.creatorChannelInstallAttempt.upsert({ where: { id: challenge.id }, create: { id: challenge.id, gpointUserId: id, telegramUserId: user.telegramUserId, expiresAt: challenge.expiresAt }, update: { telegramUserId: user.telegramUserId, state: 'WAITING_FOR_TELEGRAM', expiresAt: challenge.expiresAt, completedAt: null } });
      return { challengeId: challenge.id, expiresAt: challenge.expiresAt, status: chatId ? 'VERIFYING' : 'WAITING_FOR_CHANNEL' };
    });
  }

  @Get('start/:challengeId')
  async startChannelStatus(@Headers() h: Record<string, string | undefined>, @Param('challengeId') challengeId: string) {
    const { userId: id, user } = await authenticated(h); const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: challengeId } });
    if (!challenge || challenge.userId !== id || challenge.preparedButtonId) throw new UnauthorizedException();
    if (challenge.usedAt) return { status: 'CONNECTED' };
    if (challenge.expiresAt.getTime() <= Date.now()) {
      const proof = challenge.telegramChatId ? await prisma.telegramChannelInstallEvidence.findFirst({ where: {
        attemptId: challenge.id, actorTelegramUserId: user.telegramUserId, telegramChatId: challenge.telegramChatId,
        chatType: 'channel', newBotStatus: 'administrator', attempt: { gpointUserId: id },
      }, select: { id: true } }) : null;
      return { status: proof ? 'RECOVERABLE' : 'FAILED', reason: 'SELECTION_EXPIRED' };
    }
    if (!challenge.telegramChatId) return { status: 'WAITING_FOR_CHANNEL' };
    try {
      const result = await reconcileCreatorChannelConnection(challenge, user.telegramUserId.toString(), challenge.telegramChatId, {});
      return result.status === 'CONNECTED' ? result : { status: 'VERIFYING', channel: result.channel ?? null,
        reason: 'reason' in result ? result.reason : undefined, message: 'message' in result ? result.message : undefined };
    } catch (error) {
      if (error instanceof UnauthorizedException) return { status: 'FAILED', reason: 'ACCESS_DENIED' };
      if (error instanceof ChannelConnectionConflict) return { status: 'FAILED', reason: 'CHANNEL_UNAVAILABLE' };
      console.error('[GPoint] creator channel reconciliation failed', { reason: error instanceof Error ? error.message : 'UNKNOWN' });
      return { status: 'VERIFYING', reason: 'TELEGRAM_UNAVAILABLE', message: 'Could not verify the connection yet.' };
    }
  }

  @Post('reconcile')
  async reconcile(@Headers() h: Record<string, string | undefined>, @Body() body: { challengeId?: string }) {
    const { userId: id, user } = await authenticated(h); if (!body.challengeId) throw new BadRequestException('challengeId required');
    const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: body.challengeId } });
    if (!challenge || challenge.userId !== id || challenge.preparedButtonId || !challenge.telegramChatId) return { status: 'WAITING_FOR_CHANNEL' };
    if (challenge.usedAt) return { status: 'CONNECTED' };
    try { return await reconcileCreatorChannelConnection(challenge, user.telegramUserId.toString(), challenge.telegramChatId, {}); }
    catch (error) { console.error('[GPoint] creator channel reconciliation failed', { reason: error instanceof Error ? error.message : 'UNKNOWN' }); return { status: 'FAILED', message: 'Could not verify the connection yet.' }; }
  }

  @Post('selection/prepare')
  async prepare(@Headers() h: Record<string, string | undefined>, @Body() body: { agreementVersion?: unknown; accepted?: unknown; importConsentVersion?: unknown } = {}) {
    const { userId: id, user } = await authenticated(h);
    if (user.telegramUserId <= 0n) throw new BadRequestException('A real Telegram account is required for channel selection');
    if (body.importConsentVersion !== CHANNEL_RIGHTS_VERSION) throw new BadRequestException('Connection consent required');
    const agreement = creatorAgreementConfig();
    if (agreement) {
      if (body.accepted !== true || body.agreementVersion !== agreement.version) throw new BadRequestException('Creator agreement acceptance required');
      const acceptance = await prisma.creatorAgreementAcceptance.upsert({ where: { userId_version: { userId: id, version: agreement.version } },
        create: { userId: id, version: agreement.version, documentUrl: agreement.url }, update: {} });
      if (acceptance.documentUrl !== agreement.url) throw new BadRequestException('Creator agreement version must change when its URL changes');
    }
    const prepared = await prepareNativeChannelSelection(id, user.telegramUserId, false);
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
      const now = new Date();
      const owner = await tx.creatorOwner.findFirst({ where: { userId: id }, select: { creatorId: true } });
      const channel = owner ? await tx.telegramChannel.findUnique({ where: { creatorId: owner.creatorId } }) : null;
      if (channel?.status === 'CONNECTED' || (channel?.leaveChatRequestedAt && !channel.leaveChatConfirmedAt)) throw new BadRequestException('Channel already connected or disconnect pending');
      const superseded = await tx.telegramConnectionChallenge.findMany({ where: { userId: id, id: { not: prepared.challengeId }, usedAt: null, expiresAt: { gt: now } }, select: { id: true } });
      if (superseded.length) {
        const ids = superseded.map(row => row.id);
        await tx.telegramConnectionChallenge.updateMany({ where: { id: { in: ids }, usedAt: null }, data: { expiresAt: now } });
        await tx.creatorChannelInstallAttempt.updateMany({ where: { id: { in: ids }, state: 'WAITING_FOR_TELEGRAM' }, data: { expiresAt: now } });
      }
      await tx.productEvent.create({ data: { userId: id, eventType: CONSENT_REQUEST, entityType: 'TELEGRAM_CHALLENGE', entityId: prepared.challengeId, metadataJson: { version: CHANNEL_RIGHTS_VERSION } } });
    });
    return prepared;
  }

  @Get('selection/pending')
  async pendingSelection(@Headers() h: Record<string, string | undefined>) {
    const { userId: id } = await authenticated(h);
    const challenge = await prisma.telegramConnectionChallenge.findFirst({
      where: { userId: id, preparedButtonId: { not: null }, telegramChatId: { not: null },
        OR: [{ usedAt: null, expiresAt: { gt: new Date() } }, { usedAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) } }] },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge || !await hasAutomaticConnectionConsent(prisma, id, challenge.id)) return { challengeId: null };
    const owner = await prisma.creatorOwner.findFirst({ where: { userId: id }, select: { creatorId: true } });
    const channel = owner ? await prisma.telegramChannel.findUnique({ where: { creatorId: owner.creatorId } }) : null;
    if (challenge.usedAt) {
      if (channel?.status !== 'CONNECTED' || channel.telegramChatId !== challenge.telegramChatId ||
        channel.connectedAt?.getTime() !== challenge.usedAt.getTime()) return { challengeId: null };
      const acknowledged = await prisma.productEvent.findFirst({ where: { userId: id, eventType: 'CREATOR_CHANNEL_DASHBOARD_OPENED', entityType: 'TELEGRAM_CHALLENGE', entityId: challenge.id } });
      if (acknowledged) return { challengeId: null };
    } else if (channel?.status === 'CONNECTED' || (channel?.disconnectedAt && channel.disconnectedAt >= challenge.createdAt)) return { challengeId: null };
    return { challengeId: challenge.id };
  }

  @Post('selection/cancel')
  async cancelSelection(@Headers() h: Record<string, string | undefined>, @Body() body: { challengeId?: string }) {
    const { userId } = await authenticated(h);
    if (!body.challengeId) throw new BadRequestException('challengeId required');
    const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: body.challengeId } });
    if (!challenge || challenge.userId !== userId || !challenge.preparedButtonId) throw new UnauthorizedException();
    // A Telegram selection that already arrived must remain available for verification.
    const cancelled = await prisma.telegramConnectionChallenge.updateMany({
      where: { id: challenge.id, userId, usedAt: null, telegramChatId: null }, data: { expiresAt: new Date() },
    });
    return { status: cancelled.count ? 'CANCELLED' : 'SELECTED' };
  }

  @Post('selection/acknowledge')
  async acknowledgeSelection(@Headers() h: Record<string, string | undefined>, @Body() body: { challengeId?: string }) {
    const { userId: id } = await authenticated(h);
    if (!body.challengeId) throw new BadRequestException('challengeId required');
    return prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
      const challenge = await tx.telegramConnectionChallenge.findUnique({ where: { id: body.challengeId! } });
      if (!challenge || challenge.userId !== id || !challenge.preparedButtonId || !challenge.usedAt || !challenge.telegramChatId) throw new UnauthorizedException();
      const channel = await tx.telegramChannel.findFirst({ where: { telegramChatId: challenge.telegramChatId, status: 'CONNECTED', creator: { owners: { some: { userId: id } } } } });
      if (!channel || channel.connectedAt?.getTime() !== challenge.usedAt.getTime()) throw new UnauthorizedException();
      const where = { userId: id, eventType: 'CREATOR_CHANNEL_DASHBOARD_OPENED', entityType: 'TELEGRAM_CHALLENGE', entityId: challenge.id };
      if (!await tx.productEvent.findFirst({ where })) await tx.productEvent.create({ data: where });
      return { status: 'ACKNOWLEDGED' };
    });
  }

  @Post('reverify')
  async reverify(@Headers() h: Record<string, string | undefined>, @Body() body: { importConsentVersion?: unknown } = {}) {
    const { userId: id, user } = await authenticated(h);
    if (user.telegramUserId <= 0n) throw new BadRequestException('A real Telegram account is required for channel verification');
    const owner = await prisma.creatorOwner.findFirst({ where: { userId: id }, select: { creatorId: true } });
    const channel = owner ? await prisma.telegramChannel.findUnique({ where: { creatorId: owner.creatorId }, select: { id: true, creatorId: true, telegramChatId: true, status: true, connectedAt: true } }) : null;
    if (!channel || channel.status !== 'CONNECTED') throw new BadRequestException('connected Telegram channel required');
    // Read the stored channel using the official Bot API. Re-verification does
    // not require selecting a new chat or changing the existing connection.
    const result = await verifyExistingChannelAccess(channel.telegramChatId, user.telegramUserId.toString(), telegramApi);
    if (body.importConsentVersion === CHANNEL_RIGHTS_VERSION) await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
      const current = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
      if (!current || current.status !== 'CONNECTED' || current.connectedAt?.getTime() !== channel.connectedAt?.getTime() || current.telegramChatId !== channel.telegramChatId) throw new BadRequestException('Channel changed');
      await writeChannelRights(tx, id, current, new Date());
    });
    return result;
  }

  @Get('selection/:challengeId')
  async selectionStatus(@Headers() h: Record<string, string | undefined>, @Param('challengeId') challengeId: string) {
    const { userId: id, user } = await authenticated(h);
    const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: challengeId } });
    if (!challenge || challenge.userId !== id || !challenge.preparedButtonId) throw new UnauthorizedException();
    if (challenge.usedAt) {
      const connected = challenge.telegramChatId && await prisma.telegramChannel.findFirst({ where: { telegramChatId: challenge.telegramChatId, connectedAt: challenge.usedAt, status: 'CONNECTED', creator: { owners: { some: { userId: id } } } }, select: { id: true } });
      return { status: connected ? 'CONNECTED' : 'FAILED', reason: connected ? undefined : 'CHANNEL_CHANGED' };
    }
    if (challenge.expiresAt <= new Date()) return { status: 'FAILED', reason: 'SELECTION_EXPIRED' };
    if (!challenge.telegramChatId) return { status: 'READY' };
    if (!await hasAutomaticConnectionConsent(prisma, id, challenge.id)) return { status: 'FAILED', reason: 'CONSENT_REQUIRED' };
    try {
      const result = await reconcileCreatorChannelConnection(challenge, user.telegramUserId.toString(), challenge.telegramChatId, {});
      return result.status === 'CONNECTED' ? result : { status: 'VERIFYING', reason: 'reason' in result ? result.reason : undefined };
    } catch (error) {
      if (error instanceof UnauthorizedException) return { status: 'FAILED', reason: 'ACCESS_DENIED' };
      if (error instanceof ChannelConnectionConflict) return { status: 'FAILED', reason: 'CHANNEL_UNAVAILABLE' };
      console.warn('[GPoint] native channel verification temporarily unavailable', { reason: error instanceof Error ? error.name : 'UNKNOWN' });
      return { status: 'VERIFYING', reason: 'TELEGRAM_UNAVAILABLE' };
    }
  }

  @Post('selection/complete')
  async complete(@Headers() h: Record<string, string | undefined>, @Body() body: { challengeId?: string }) {
    if (!body.challengeId) throw new BadRequestException('challengeId required');
    return this.selectionStatus(h, body.challengeId);
  }

  @Post('connect/start')
  async start(@Headers() h: Record<string, string | undefined>) {
    const { userId: id } = await owned(h); const user = await prisma.user.findUnique({ where: { id }, select: { telegramUserId: true } });
    if (!user || user.telegramUserId <= 0n) throw new BadRequestException('A real Telegram account is required for channel selection');
    const requestId = randomInt(1, 2_147_483_647); const challenge = await prisma.telegramConnectionChallenge.create({ data: { requestId, userId: id, expiresAt: new Date(Date.now() + challengeLifetimeMs) } });
    const selector = preparedChannelButton(requestId);
    const keyboard = { keyboard: [[selector]], resize_keyboard: true, one_time_keyboard: true };
    await telegramApi('sendMessage', { chat_id: user.telegramUserId.toString(), text: 'Select the channel you administer and where GPoint is already an administrator. The request expires in 10 minutes.', reply_markup: keyboard });
    return { challengeId: challenge.id, requestId, expiresAt: challenge.expiresAt, botUsername: process.env.TELEGRAM_BOT_USERNAME ?? null, instructions: 'Open the GPoint bot chat and tap Select Telegram channel.' };
  }
}

@Controller('creator/me/telegram-channel')
export class TelegramChannelController {
  @Get() async get(@Headers() h: Record<string, string | undefined>) { const { creatorId } = await owned(h); const channel = await prisma.telegramChannel.findUnique({ where: { creatorId } }); return publicChannel(await hydrateConnectedChannelAvatar(channel)); }
  @Patch() async update(@Headers() h: Record<string, string | undefined>, @Body() body: { publicationMode?: string; importPaused?: boolean; importMode?: unknown; importHashtag?: unknown }) {
    const { creatorId } = await owned(h);
    if (!body || body.importMode !== undefined || body.importHashtag !== undefined) throw new BadRequestException('obsolete import settings');
    const data: { publicationMode?: string; importPaused?: boolean } = {};
    if (body.publicationMode !== undefined) {
      if (!publicationModes.has(body.publicationMode)) throw new BadRequestException('invalid publication mode');
      data.publicationMode = body.publicationMode;
    }
    if (body.importPaused !== undefined) {
      if (typeof body.importPaused !== 'boolean') throw new BadRequestException('invalid import pause state');
      data.importPaused = body.importPaused;
    }
    if (!Object.keys(data).length) throw new BadRequestException('at least one channel setting is required');
    const channel = await prisma.$transaction(async tx => {
      // The importer locks this same row before publishing. Update existing
      // publications and the setting together, including pending revisions.
      await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "creatorId" = ${creatorId} FOR UPDATE`;
      const current = await tx.telegramChannel.update({ where: { creatorId }, data });
      if (data.publicationMode !== undefined) {
        await tx.post.updateMany({ where: { source: 'TELEGRAM_CHANNEL', telegramChannelId: current.id,
          telegramSourceChatId: current.telegramChatId }, data: { telegramPublicationMode: data.publicationMode } });
      }
      return current;
    });
    return publicChannel(channel);
  }
  @Delete() async disconnect(@Headers() h: Record<string, string | undefined>) { const { creatorId } = await owned(h); return publicChannel(await requestChannelDisconnect(creatorId, telegramApi, prisma)); }
  @Post('posts/:id/archive') async archive(@Headers() h: Record<string, string | undefined>, @Param('id') id: string) { const { creatorId } = await owned(h); const post = await prisma.post.findFirst({ where: { id, creatorId, source: 'TELEGRAM_CHANNEL' } }); if (!post) throw new BadRequestException('imported post not found'); return prisma.post.update({ where: { id }, data: { status: 'HIDDEN', ingestStatus: 'ARCHIVED' } }); }
}

@Controller('internal/telegram')
export class TelegramChannelVerificationController {
  @Post('my-chat-member')
  async myChatMember(@Headers() headers: Record<string, string | undefined>, @Body() body: { updateId?: number; date?: number; from?: { id?: number | string }; chat?: { id?: number | string; type?: string; title?: string; username?: string }; old_chat_member?: { status?: string }; new_chat_member?: { status?: string; can_post_messages?: boolean; [key: string]: unknown } }) {
    const expected = process.env.TELEGRAM_WEBHOOK_SECRET; if (!expected || headers['x-telegram-webhook-secret'] !== expected) throw new UnauthorizedException();
    const senderId = body.from?.id?.toString(); const chat = body.chat; const next = body.new_chat_member;
    console.info('[GPoint] my_chat_member handler started', { chatType: chat?.type ?? null, newStatus: next?.status ?? null, actorPresent: Boolean(senderId), chatPresent: Boolean(chat?.id) });
    if (!senderId || !chat?.id || chat.type !== 'channel' || !next?.status || body.updateId === undefined) throw new BadRequestException('channel membership evidence required');
    if (!/^\d+$/.test(senderId)) throw new UnauthorizedException('invalid Telegram actor');
    const chatId = chat.id.toString();
    const eventDate = Number.isSafeInteger(body.date) && body.date! > 0 && body.date! < 4_102_444_800 ? new Date(body.date! * 1000) : null;
    // Telegram timestamps have second precision. A delayed update must not bind to a newer attempt.
    const attempt = await prisma.creatorChannelInstallAttempt.findFirst({ where: { telegramUserId: BigInt(senderId), state: 'WAITING_FOR_TELEGRAM', expiresAt: { gt: eventDate ?? new Date() },
      ...(eventDate ? { createdAt: { lt: new Date(eventDate.getTime() + 1000) } } : {}) }, orderBy: { createdAt: 'desc' } });
    const evidence = await prisma.telegramChannelInstallEvidence.upsert({ where: { telegramUpdateId: body.updateId }, create: { telegramUpdateId: body.updateId, attemptId: attempt?.id, telegramChatId: chatId, chatType: chat.type, chatTitle: chat.title, actorTelegramUserId: BigInt(senderId), oldBotStatus: body.old_chat_member?.status, newBotStatus: next.status, botRightsSnapshot: next as any, eventDate }, update: {} });
    console.info('[GPoint] my_chat_member evidence persisted', { duplicate: evidence.attemptId !== attempt?.id, state: attempt ? 'MATCHED' : 'UNCLAIMED' });
    // A redelivered update belongs to its original attempt, not a later reconnect.
    if (!attempt || evidence.attemptId !== attempt.id || next.status !== 'administrator') return { status: 'UNCLAIMED', evidenceId: evidence.id };
    const latest = await prisma.creatorChannelInstallAttempt.findFirst({ where: { gpointUserId: attempt.gpointUserId, state: 'WAITING_FOR_TELEGRAM' }, orderBy: { createdAt: 'desc' } });
    const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { id: attempt.id } });
    if (latest?.id !== attempt.id || !challenge || challenge.preparedButtonId || challenge.usedAt ||
      challenge.expiresAt <= (eventDate ?? new Date()) || (challenge.telegramChatId && challenge.telegramChatId !== chatId)) return { status: 'UNCLAIMED', evidenceId: evidence.id };
    // Persist the trusted channel identity before any fallible Bot API calls.
    // Subsequent status polling can complete the attempt even if a Telegram call fails.
    const bound = await prisma.telegramConnectionChallenge.updateMany({ where: { id: challenge.id, userId: attempt.gpointUserId, usedAt: null, expiresAt: { gt: eventDate ?? new Date() }, OR: [{ telegramChatId: null }, { telegramChatId: chatId }] }, data: { telegramChatId: chatId } });
    if (bound.count !== 1) return { status: 'UNCLAIMED', evidenceId: evidence.id };
    if (challenge.expiresAt <= new Date()) return { status: 'VERIFYING' };
    console.info('[GPoint] my_chat_member pending connection found', { state: challenge.telegramChatId ? 'BOUND' : 'WAITING_FOR_CHANNEL' });
    try {
      const result = await reconcileCreatorChannelConnection(challenge, senderId, chatId, chat);
      console.info('[GPoint] my_chat_member finalization complete', { status: result.status });
      return result;
    } catch (error) {
      console.error('[GPoint] my_chat_member finalization failed', { reason: error instanceof Error ? error.message : 'UNKNOWN' });
      // Identity is durable; the authenticated status request can retry.
      return { status: 'VERIFYING' };
    }
  }

  @Post('chat-shared')
  async chatShared(@Headers() headers: Record<string, string | undefined>, @Body() body: { from?: { id?: number | string }; chat_shared?: { request_id?: number; chat_id?: number | string; title?: string; username?: string } }) {
    const expected = process.env.TELEGRAM_WEBHOOK_SECRET; if (!expected || headers['x-telegram-webhook-secret'] !== expected) throw new UnauthorizedException();
    const senderId = body.from?.id?.toString(); const shared = body.chat_shared; if (!senderId || !shared?.request_id || shared.chat_id === undefined) throw new BadRequestException('chat_shared data required');
    const challenge = await prisma.telegramConnectionChallenge.findUnique({ where: { requestId: shared.request_id }, include: { user: true } });
    if (!challenge?.preparedButtonId || challenge.expiresAt <= new Date() && !challenge.usedAt) throw new UnauthorizedException('challenge expired or unknown');
    if (challenge.user.telegramUserId.toString() !== senderId) throw new UnauthorizedException('challenge belongs to another Telegram user');
    const chatId = shared.chat_id.toString();
    if (!/^-\d+$/.test(chatId) || !await hasAutomaticConnectionConsent(prisma, challenge.userId, challenge.id)) throw new UnauthorizedException('Invalid channel selection');
    if (challenge.usedAt) {
      if (challenge.telegramChatId !== chatId) throw new UnauthorizedException('Channel selection changed');
      return { status: 'CONNECTED' };
    }
    const bound = await prisma.telegramConnectionChallenge.updateMany({
      where: { id: challenge.id, userId: challenge.userId, usedAt: null, expiresAt: { gt: new Date() }, OR: [{ telegramChatId: null }, { telegramChatId: chatId }] },
      data: { telegramChatId: chatId },
    });
    if (bound.count !== 1) throw new UnauthorizedException('Channel selection changed');
    // Persist the authenticated selection before contacting Telegram. Polling retries
    // verification if Bot API permissions have not yet propagated.
    try { return await reconcileCreatorChannelConnection(challenge, senderId, chatId, shared); }
    catch (error) {
      console.warn('[GPoint] native channel verification deferred', { reason: error instanceof Error ? error.name : 'UNKNOWN' });
      return { status: 'VERIFYING' };
    }
  }
}
