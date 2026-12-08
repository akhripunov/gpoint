export type TelegramInternalPath = 'update' | 'chat-shared' | 'my-chat-member' | 'codex-approve' | 'stars/pre-checkout' | 'stars/successful-payment';
export function telegramInternalUrl(path: TelegramInternalPath, options?: { baseUrl?: string; production?: boolean }): URL | null;
