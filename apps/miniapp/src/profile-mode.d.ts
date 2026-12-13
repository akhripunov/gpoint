export function hasCreatorModeAccess(
  creatorResponse: { creator?: { id?: string | null } | null } | null | undefined,
  telegramChannel: { status?: string | null } | null | undefined,
): boolean;

export function resolveCreatorModeDisconnect(input: {
  wasConnected: boolean;
  available: boolean;
  creatorConfirmed: boolean;
  hasCreator: boolean;
  channelConfirmed: boolean;
}): { wasConnected: boolean; disconnected: boolean };
