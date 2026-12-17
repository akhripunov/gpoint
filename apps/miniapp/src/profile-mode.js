export function hasCreatorModeAccess(creatorResponse) {
  return typeof creatorResponse?.creator?.id === "string"
    && creatorResponse.creator.id.length > 0
    && creatorResponse.creatorRegistered === true;
}
