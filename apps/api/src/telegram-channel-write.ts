export function connectedChannelUpsertData<T extends object>(creatorId: string, channelData: T) {
  // Connection refreshes must never reset publication or pause preferences.
  const settings = new Set(['importMode', 'importHashtag', 'importPaused', 'publicationMode', 'importRequiresReview']);
  const update = Object.fromEntries(Object.entries(channelData).filter(([key]) => !settings.has(key))) as Partial<T>;
  return {
    create: { creatorId, ...channelData },
    update,
  };
}
