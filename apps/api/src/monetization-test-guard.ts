// The official Telegram test datacenter must never share production credentials or data.
export function assertIsolatedMonetizationTest(env: NodeJS.ProcessEnv) {
  let db: URL;
  try { db = new URL(env.DATABASE_URL ?? ''); } catch { throw new Error('ISOLATED_TEST_DATABASE_REQUIRED'); }
  if (env.NODE_ENV !== 'test' || env.GPOINT_TELEGRAM_STARS_TEST_MODE !== 'true' ||
      !env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET ||
      env.TELEGRAM_BOT_TOKEN || env.GPOINT_MONETIZATION_ENV === 'production' ||
      !['postgres:', 'postgresql:'].includes(db.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) ||
      !/(?:^|_)test$/i.test(db.pathname.slice(1)) ||
      !/^[1-9]\d*(?:\s*,\s*[1-9]\d*)*$/.test(env.GPOINT_TELEGRAM_STARS_TEST_USER_IDS ?? '') ||
      Object.keys(env).some(k => /^(?:EROS_|GPOINT_EROS_)/.test(k) && Boolean(env[k])) ||
      Boolean(env.REDIS_URL)) throw new Error('UNSAFE_MONETIZATION_TEST_CONFIGURATION');
}
