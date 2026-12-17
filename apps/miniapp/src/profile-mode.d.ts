export function hasCreatorModeAccess(
  creatorResponse: { creator?: { id?: string | null } | null; creatorRegistered?: boolean } | null | undefined,
  telegramChannel?: { status?: string | null } | null,
): boolean;
