export type TelegramInternalPath = 'update' | 'app-age' | 'chat-shared' | 'my-chat-member' | 'codex-approve' | 'support' | 'stars/pre-checkout' | 'stars/successful-payment' | 'stars/create-invoice' | 'stars/transaction';
export function telegramInternalUrl(path: TelegramInternalPath, options?: { baseUrl?: string; production?: boolean; testMode?: boolean }): URL | null;
