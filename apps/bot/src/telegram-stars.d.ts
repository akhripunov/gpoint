export type TelegramAllowedUpdate = 'message' | 'channel_post' | 'edited_channel_post' | 'my_chat_member' | 'pre_checkout_query';
export function allowedTelegramUpdates(current?: TelegramAllowedUpdate[]): TelegramAllowedUpdate[];
export function telegramStarsPaymentPayload(updateId: number, message: any): { updateId: number; telegramUserId: string; payment: { invoicePayload: string; currency: string; totalAmount: number; telegramPaymentChargeId: string } } | null;
export function forwardTelegramStarsPayment(options: { updateId: number; message: any; url?: string | null; secret?: string; fetchImpl?: typeof fetch }): Promise<boolean>;
export function answerTelegramStarsPreCheckout(options: { updateId: number; query: any; url?: string | null; secret?: string; fetchImpl?: typeof fetch; answer: (ok: boolean, errorMessage?: string) => Promise<unknown>; timeoutMs?: number }): Promise<boolean>;
