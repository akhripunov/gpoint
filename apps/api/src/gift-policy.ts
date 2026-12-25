import { paymentSupportUrl, paymentTermsUrl } from './payment-support.js';
import { productionMonetizationConfigured, paymentPurchaseAllowed, telegramIdentityFingerprint } from './monetization-environment.js';

export function giftPurchaseEnvironment(userId: string, env: NodeJS.ProcessEnv = process.env): 'TEST' | 'PRODUCTION' | null {
  if (productionMonetizationConfigured(env) && env.GPOINT_MONETIZATION_PAYMENTS_APPROVED === 'true' &&
      env.GPOINT_GIFTS_PURCHASE === 'true' && paymentSupportUrl(env) && paymentTermsUrl(env) && paymentPurchaseAllowed(userId, env)) return 'PRODUCTION';
  if (env.NODE_ENV !== 'test' || env.GPOINT_TELEGRAM_STARS_TEST_MODE !== 'true' || !env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN) return null;
  try {
    const db = new URL(env.DATABASE_URL ?? '');
    if (['localhost','127.0.0.1','[::1]'].includes(db.hostname) && /(?:^|_)test$/i.test(db.pathname.slice(1)) &&
        (env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS ?? '').split(',').map(s => s.trim()).includes(userId) && /^[1-9]\d*$/.test(userId)) return 'TEST';
  } catch { /* Fail closed. */ }
  return null;
}
export function giftOrderAuthorized(order: { environment: string; botIdentity: string }, env: NodeJS.ProcessEnv = process.env) {
  if (order.environment === 'PRODUCTION') return productionMonetizationConfigured(env) &&
    order.botIdentity === telegramIdentityFingerprint(env.TELEGRAM_BOT_TOKEN!);
  return order.environment === 'TEST' && env.NODE_ENV === 'test' && env.GPOINT_TELEGRAM_STARS_TEST_MODE === 'true' &&
    Boolean(env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN) && order.botIdentity === telegramIdentityFingerprint(env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN!);
}
