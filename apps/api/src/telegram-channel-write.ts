export function connectedChannelUpsertData<T extends { importMode: string }>(creatorId: string, channelData: T) {
  const update = Object.fromEntries(Object.entries(channelData).filter(([key]) => key !== 'importMode')) as Omit<T, 'importMode'>;
  return {
    create: { creatorId, ...channelData },
    update,
  };
}
