export function hasCreatorModeAccess(creatorResponse, telegramChannel) {
  return typeof creatorResponse?.creator?.id === "string"
    && creatorResponse.creator.id.length > 0
    && telegramChannel?.status === "CONNECTED";
}

// Consume a confirmed loss of creator mode once. A later explicit reconnect
// must stay in the existing onboarding/dashboard instead of bouncing back.
export function resolveCreatorModeDisconnect({ wasConnected, available, creatorConfirmed, hasCreator, channelConfirmed }) {
  if (available) return { wasConnected: true, disconnected: false };
  const disconnected = wasConnected && creatorConfirmed && (!hasCreator || channelConfirmed);
  return { wasConnected: wasConnected && !disconnected, disconnected };
}
