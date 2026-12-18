/** Channel-specific consent is recorded only after an authenticated connection
 * challenge succeeds. Historical channel membership is not consent. */
export const SMART_IMPORT_CONSENT_VERSION = 'channel-ai-v2';
export const CONSENT_REQUEST = 'SMART_IMPORT_CONSENT_REQUEST';
export const CONSENT_GRANTED = 'SMART_IMPORT_CHANNEL_CONSENT';
type Channel = { id: string; creatorId: string; telegramChatId: string; connectedAt: Date | null; status: string };
export async function recordConnectionConsent(tx: any, userId: string, challengeId: string, channel: Channel) {
  const request = await tx.productEvent.findFirst({ where: { userId, eventType: CONSENT_REQUEST, entityType: 'TELEGRAM_CHALLENGE', entityId: challengeId } });
  if (!request || request.metadataJson?.version !== SMART_IMPORT_CONSENT_VERSION || !channel.connectedAt) return false;
  return writeConsent(tx, userId, channel, request.createdAt);
}
export async function writeConsent(tx: any, userId: string, channel: Channel, acceptedAt: Date) {
  if (!channel.connectedAt || channel.status !== 'CONNECTED') return false;
  await tx.productEvent.create({ data: { userId, creatorId: channel.creatorId, eventType: CONSENT_GRANTED,
    entityType: 'TELEGRAM_CHANNEL', entityId: channel.id, metadataJson: { version: SMART_IMPORT_CONSENT_VERSION,
      chatId: channel.telegramChatId, connectedAt: channel.connectedAt.toISOString(), acceptedAt: acceptedAt.toISOString(),
      scope: 'public-text-images-video', rightsAndParticipantConsentAttested: true, adultParticipantsAttested: true, publicNonConfidentialAttested: true, aiProcessing: true } } });
  return true;
}
export async function channelHasImportConsent(tx: any, channel: Channel, extended = false) {
  if (channel.status !== 'CONNECTED' || !channel.connectedAt) return false;
  const owners: { userId: string }[] = await tx.creatorOwner.findMany({ where: { creatorId: channel.creatorId, role: 'OWNER' }, select: { userId: true } });
  const grants = await tx.productEvent.findMany({ where: { creatorId: channel.creatorId, eventType: CONSENT_GRANTED,
    entityType: 'TELEGRAM_CHANNEL', entityId: channel.id }, orderBy: { createdAt: 'desc' } });
  return grants.some((g: any) => { const m = g.metadataJson; return owners.some(o => o.userId === g.userId) && ((m?.version === SMART_IMPORT_CONSENT_VERSION && m.scope === 'public-text-images-video') || (!extended && m?.version === 'channel-ai-v1' && m.scope === 'ordinary-images-only'))
    && m.chatId === channel.telegramChatId && m.connectedAt === channel.connectedAt!.toISOString()
    && m.rightsAndParticipantConsentAttested === true && m.adultParticipantsAttested === true && m.publicNonConfidentialAttested === true && m.aiProcessing === true
    && typeof m.acceptedAt === 'string' && Number.isFinite(Date.parse(m.acceptedAt)); });
}
