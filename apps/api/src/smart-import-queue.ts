import { lockPost, ownerRemovedPost } from './owner-post-removal.js';
import { createHash } from 'node:crypto';
import type { TelegramChannelPost } from './telegram-ingestion.js';
/** Local screening before any external request. Unmatched text is not proof
 * that an image is private-data-free. Scoped authorization remains required. */
export function containsPrivateText(text: string) {
  return /(?:\b(?:IBAN|SWIFT|CVV|passport|password|bank statement|payment receipt)\b|(?<![\p{L}\p{N}_])(?:пароль|паспорт|банковские реквизиты|чек перевода)(?![\p{L}\p{N}_])|\b\d(?:[ -]?\d){12,18}\b)/iu.test(text);
}
/** Remove external identifiers before analysis without rewriting the author's remaining lines. */
export function privateAnalysisText(message: TelegramChannelPost) {
  let text = message.caption ?? message.text ?? '';
  const entities = message.caption != null ? message.caption_entities ?? [] : message.entities ?? [];
  const links = entities.filter(e => e.type === 'text_link' || e.type === 'url' || e.type === 'mention' || e.type === 'email' || e.type === 'phone_number')
    .filter(e => Number.isInteger(e.offset) && Number.isInteger(e.length) && Number(e.offset) >= 0 && Number(e.length) > 0)
    .sort((a,b) => Number(b.offset) - Number(a.offset));
  for (const e of links) text = text.slice(0, e.offset) + text.slice(Number(e.offset) + Number(e.length));
  return text.replace(/https?:\/\/[^\s]+|(?:t\.me|telegram\.me)\/[^\s]+/gi, '')
    .replace(/(^|\s)@[\w]{4,}/g, '$1').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '').trim();
}

export function importVersion(m: TelegramChannelPost) {
  return createHash('sha256').update(JSON.stringify([m.text, m.caption, m.entities, m.caption_entities, m.photo, m.video, m.document, m.media_group_id, m.edit_date])).digest('hex');
}
/** Approval is bound to the exact immutable job revision. */
export function preflightApproved(job: { channelId: string; version: string; result: unknown }, message: TelegramChannelPost) {
  const approval = (job.result as any)?.preflight;
  return job.version === importVersion(message) && Boolean(approval?.reviewer && approval?.at
    && approval.rights === true && approval.consent === true && approval.age === true
    && approval.privacy === true && approval.fullMediaReviewed === true && approval.aiProcessing === true);
}
export function supportedMedia(m: TelegramChannelPost): 'image/jpeg'|'video/mp4'|null {
  if (m.video_note) return null;
  if (m.photo?.length) return 'image/jpeg';
  if (m.video && (!m.video.mime_type || m.video.mime_type === 'video/mp4')) return 'video/mp4';
  return null;
}
export function eligibleMessage(m: TelegramChannelPost, channel: { status: string; importPaused: boolean }) {
  const raw = m.caption ?? m.text ?? '';
  return channel.status === 'CONNECTED' && !channel.importPaused && Boolean(supportedMedia(m)) && !/(^|\s)#nogpoint\b/i.test(raw);
}
export async function enqueueSmartImport(db: any, m: TelegramChannelPost, edited = false) {
  const channel = await db.telegramChannel.findUnique({ where: { telegramChatId: String(m.chat.id) } });
  if (!channel || channel.status !== 'CONNECTED') return { status: 'IGNORED' };
  const version = importVersion(m);
  return db.$transaction(async (tx: any) => {
    await tx.$queryRaw`SELECT "id" FROM "TelegramChannel" WHERE "id" = ${channel.id} FOR UPDATE`;
    const current = await tx.telegramChannel.findUnique({ where: { id: channel.id } });
    if (!current || current.status !== 'CONNECTED' || current.telegramChatId !== String(m.chat.id)) return { status: 'IGNORED' };
    const post = await tx.post.findFirst({ where: { telegramChannelId: channel.id, telegramSourceChatId: String(m.chat.id),
      ...(m.media_group_id ? { telegramMediaGroupId: m.media_group_id } : { telegramMessageId: m.message_id }) }, select: { id: true } });
    if (post) {
      await lockPost(tx, post.id);
      if (await ownerRemovedPost(tx, post.id)) return { status: 'IGNORED' };
    }
    const key = { channelId: channel.id, chatId: String(m.chat.id), messageId: m.message_id, version };
    const existing = await tx.smartImportJob.findUnique({ where: { channelId_chatId_messageId_version: key } });
    if (existing) return { status: 'DUPLICATE' };
    const previous = await tx.smartImportJob.findFirst({ where: { channelId: channel.id, chatId: String(m.chat.id), messageId: m.message_id },
      orderBy: { createdAt: 'desc' } });
    const archived = await tx.smartImportJob.findFirst({ where: { channelId: channel.id, chatId: String(m.chat.id),
      archivedAt: { not: null }, OR: [{ messageId: m.message_id }, ...(m.media_group_id ? [{ groupId: m.media_group_id }] : [])] } });
    if (archived) return { status: 'IGNORED' };
    const editDate = m.edit_date ?? 0;
    const previousEditDate = Number((previous?.result as any)?.sourceEditDate ?? 0);
    if (previous && (!edited || editDate < previousEditDate)) return { status: 'STALE' };
    const ambiguousEdit = Boolean(previous && edited && editDate === previousEditDate);
    const lastGroup = m.media_group_id ? await tx.smartImportJob.findFirst({ where: {
      channelId: channel.id, chatId: String(m.chat.id), groupId: m.media_group_id }, orderBy: { createdAt: 'desc' } }) : previous;
    const createdAt = new Date(Math.max(Date.now(), (lastGroup?.createdAt.getTime() ?? 0) + 1));
    if (edited || m.media_group_id) {
      // Hide immediately and record even ineligible edits, so older in-flight jobs cannot republish.
      await tx.post.updateMany({ where: { telegramChannelId: channel.id, telegramSourceChatId: String(m.chat.id),
        ...(m.media_group_id ? { telegramMediaGroupId: m.media_group_id } : { telegramMessageId: m.message_id }) },
        data: { status: 'HIDDEN', ingestStatus: 'ARCHIVED', publishedAt: null } });
    }
    const eligible = eligibleMessage(m, current);
    if (!eligible && !edited) return { status: 'IGNORED' };
    const payload = { ...m }; delete payload.mediaBytesBase64;
    await tx.smartImportJob.create({ data: { ...key, groupId: m.media_group_id ?? null,
      state: ambiguousEdit && eligible ? 'REVIEW' : eligible ? 'QUEUED' : 'SKIPPED',
      reason: ambiguousEdit && eligible ? 'ambiguous-edit-order' : eligible ? null : 'ineligible-edit', createdAt,
      payload: eligible ? payload : {}, result: { connectedAt: current.connectedAt?.toISOString() ?? null, sourceEditDate: editDate },
      nextAttemptAt: new Date(Date.now() + (m.media_group_id ? 8000 : 0)) } });
    return { status: ambiguousEdit && eligible ? 'REVIEW' : eligible ? 'QUEUED' : 'IGNORED' };
  });
}
