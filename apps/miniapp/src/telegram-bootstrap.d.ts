export function waitForTelegramInitData(
  read: () => string | null,
  hasTelegramLaunch: () => boolean,
  sleep?: (ms: number) => Promise<void>,
): Promise<string | null>;
