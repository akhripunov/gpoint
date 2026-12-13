export function hasCreatorModeAccess(
  creatorResponse: { creator?: { id?: string | null } | null } | null | undefined,
  telegramChannel: { status?: string | null } | null | undefined,
): boolean;
