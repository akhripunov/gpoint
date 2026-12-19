/** Grants are scoped to the connected channel, owner and connection generation. */
export const SMART_IMPORT_CONSENT_VERSION = 'channel-ai-v2';
export const CHANNEL_RIGHTS_VERSION = 'channel-rights-v4';
const PREVIOUS_RIGHTS_VERSION = 'channel-ai-v3';
export const CONSENT_REQUEST = 'SMART_IMPORT_CONSENT_REQUEST';
export const CONSENT_GRANTED = 'SMART_IMPORT_CHANNEL_CONSENT';
type Channel = { id: string; creatorId: string; telegramChatId: string; connectedAt: Date | null; status: string };
export async function recordConnectionConsent(tx: any, userId: string, challengeId: string, channel: Channel) {
  const request = await tx.productEvent.findFirst({ where: { userId, eventType: CONSENT_REQUEST, entityType: 'TELEGRAM_CHALLENGE', entityId: challengeId } });
  if (!request || !channel.connectedAt || channel.status !== 'CONNECTED'
    || !(request.createdAt instanceof Date) || !Number.isFinite(request.createdAt.getTime()) || request.createdAt > channel.connectedAt) return false;
  if (request.metadataJson?.version === SMART_IMPORT_CONSENT_VERSION) return writeConsent(tx, userId, channel, request.createdAt);
  if (![CHANNEL_RIGHTS_VERSION, PREVIOUS_RIGHTS_VERSION].includes(request.metadataJson?.version)) return false;
  return writeChannelRights(tx, userId, channel, request.createdAt, request.metadataJson.version);
}
export async function writeChannelRights(tx: any, userId: string, channel: Channel, acceptedAt: Date, version = CHANNEL_RIGHTS_VERSION) {
  if (!channel.connectedAt || channel.status !== 'CONNECTED') return false;
  await tx.productEvent.create({ data: { userId, creatorId: channel.creatorId, eventType: CONSENT_GRANTED,
    entityType: 'TELEGRAM_CHANNEL', entityId: channel.id, metadataJson: { version,
      chatId: channel.telegramChatId, connectedAt: channel.connectedAt.toISOString(), acceptedAt: acceptedAt.toISOString(),
      scope: 'public-text-images-video', rightsConfirmed: true, aiProcessing: true } } });
  return true;
}
/** Read/write the historical explicitly attested v2 contract only. */
export async function writeConsent(tx: any, userId: string, channel: Channel, acceptedAt: Date) {
  if (!channel.connectedAt || channel.status !== 'CONNECTED') return false;
  await tx.productEvent.create({ data: { userId, creatorId: channel.creatorId, eventType: CONSENT_GRANTED,
    entityType: 'TELEGRAM_CHANNEL', entityId: channel.id, metadataJson: { version: SMART_IMPORT_CONSENT_VERSION,
      chatId: channel.telegramChatId, connectedAt: channel.connectedAt.toISOString(), acceptedAt: acceptedAt.toISOString(),
      scope: 'public-text-images-video', rightsAndParticipantConsentAttested: true, adultParticipantsAttested: true, publicNonConfidentialAttested: true, aiProcessing: true } } });
  return true;
}
export async function channelHasImportConsent(tx: any, channel: Channel, extended = false, participants = false) {
  if (channel.status !== 'CONNECTED' || !channel.connectedAt || !channel.telegramChatId) return false;
  const owners: { userId: string }[] = await tx.creatorOwner.findMany({ where: { creatorId: channel.creatorId, role: 'OWNER' }, select: { userId: true } });
  const grants = await tx.productEvent.findMany({ where: { creatorId: channel.creatorId, eventType: CONSENT_GRANTED,
    entityType: 'TELEGRAM_CHANNEL', entityId: channel.id }, orderBy: { createdAt: 'desc' } });
  return grants.some((g: any) => {
    const m = g.metadataJson;
    if (!owners.some(o => o.userId === g.userId) || !m || m.chatId !== channel.telegramChatId
      || m.connectedAt !== channel.connectedAt!.toISOString()
      || typeof m.acceptedAt !== 'string' || !Number.isFinite(Date.parse(m.acceptedAt))) return false;
    if ((m.version === CHANNEL_RIGHTS_VERSION || m.version === PREVIOUS_RIGHTS_VERSION) && m.aiProcessing === true)
      return !participants && m.scope === 'public-text-images-video' && m.rightsConfirmed === true;
    const scope = (m.version === SMART_IMPORT_CONSENT_VERSION && m.scope === 'public-text-images-video')
      || (!extended && m.version === 'channel-ai-v1' && m.scope === 'ordinary-images-only');
    return scope && m.aiProcessing === true && m.rightsAndParticipantConsentAttested === true && m.adultParticipantsAttested === true && m.publicNonConfidentialAttested === true;
  });
}

/** Recover only an actual rights declaration bound to the successful connection.
 * A Telegram membership or a later unrelated challenge cannot substitute for it. */
export async function recoverConnectionConsent(tx: any, channel: Channel) {
  if (channel.status !== 'CONNECTED' || !channel.connectedAt) return false;
  const owners: { userId: string }[] = await tx.creatorOwner.findMany({ where: { creatorId: channel.creatorId, role: 'OWNER' }, select: { userId: true } });
  if (!owners.length) return false;
  const challenges = await tx.telegramConnectionChallenge.findMany({ where: {
    userId: { in: owners.map(o => o.userId) }, telegramChatId: channel.telegramChatId,
    usedAt: channel.connectedAt, preparedButtonId: null
  } });
  for (const challenge of challenges) {
    if (await recordConnectionConsent(tx, challenge.userId, challenge.id, channel)) return true;
  }
  return false;
}
