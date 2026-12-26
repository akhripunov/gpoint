export type MiniAppView = 'for-you' | 'reels' | 'explore' | 'following' | 'vip' | 'stars' | 'account' | 'settings';
export function miniAppPostPath(id: string): string;
export function miniAppPostIdFromLocation(pathname: string, search?: string): string | null;
export function miniAppViewPath(view: string): string;
export function miniAppViewFromLocation(pathname: string, search?: string): MiniAppView | null;
export function miniAppLaunchFromLocation(search: string, telegramStart: string | null): string | null;
export function miniAppTelegramReopenUrl(search: string, pathname?: string): string | null;
