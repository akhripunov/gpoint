export function resolveViewport(input: {innerHeight?: number; visualHeight?: number; visualScale?: number; visualTop?: number; telegramHeight?: number; stableHeight?: number}): {height: number | undefined; stableHeight: number | undefined; visualTop: number};
export function installTelegramViewport(win?: Window): () => void;
