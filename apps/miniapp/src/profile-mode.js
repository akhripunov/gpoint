export function hasCreatorModeAccess(creatorResponse, telegramChannel) {
  return typeof creatorResponse?.creator?.id === "string"
    && creatorResponse.creator.id.length > 0
    && telegramChannel?.status === "CONNECTED";
}
