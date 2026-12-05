export type TelegramChannelMetadataSource = {
  id: number | string;
  type: string;
  title?: string;
  username?: string;
  description?: string;
  photo?: { big_file_id?: string; small_file_id?: string; big_file_unique_id?: string; small_file_unique_id?: string };
};

export function reconcileTelegramChannelMetadata(
  current: { telegramChatId: string; title: string | null; description?: string | null },
  chat: TelegramChannelMetadataSource,
  creator: { displayName: string; profile?: { bio?: string | null } | null },
) {
  if (chat.type !== 'channel' || String(chat.id) !== current.telegramChatId) throw new Error('Telegram chat identity mismatch');
  const nextTitle = chat.title ?? null;
  const nextDescription = chat.description ?? null;
  const channel = {
    title: nextTitle,
    username: chat.username ?? null,
    description: nextDescription,
    photoFileUniqueId: chat.photo?.big_file_unique_id ?? chat.photo?.small_file_unique_id ?? null,
  };
  const creatorPatch: { displayName?: string } = {};
  if (current.title && creator.displayName === current.title && nextTitle) creatorPatch.displayName = nextTitle;
  const profilePatch: { bio?: string } = {};
  if (current.description !== null && current.description !== undefined && creator.profile?.bio === current.description) profilePatch.bio = nextDescription ?? '';
  return { channel, creator: creatorPatch, profile: profilePatch };
}
