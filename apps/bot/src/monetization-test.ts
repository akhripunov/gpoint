import { telegramInternalUrl } from './telegram-api-url.js';

if (process.env.NODE_ENV !== 'test' || process.env.GPOINT_TELEGRAM_STARS_TEST_MODE !== 'true' ||
    !process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN ||
    !process.env.TELEGRAM_WEBHOOK_SECRET || !process.env.PUBLIC_APP_URL ||
    !telegramInternalUrl('update', { baseUrl: process.env.GPOINT_INGEST_URL, testMode: true })) {
  throw new Error('ISOLATED_TELEGRAM_TEST_BOT_REQUIRED');
}
await import('./main.js');
