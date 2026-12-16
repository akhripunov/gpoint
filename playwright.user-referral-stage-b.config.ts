import { defineConfig, devices } from '@playwright/test';
const database = process.env.DATABASE_URL;
if (!database || !/^postgres(?:ql)?:\/\/(?:[^@]+@)?(?:127\.0\.0\.1|localhost):\d+\/[a-z0-9_]*_test$/.test(database)) throw new Error('Disposable loopback test database required');
const flags = 'NODE_ENV=test GPOINT_REFERRAL_TEST_MODE=true GPOINT_REFERRAL_AVAILABLE=true GPOINT_TRIAL_TRACKING=true GPOINT_REFERRAL_ATTRIBUTION=true GPOINT_REFERRAL_REWARDS=true GPOINT_AI_ACCESS_ENFORCEMENT=true TELEGRAM_BOT_TOKEN=local-referral-test-token TELEGRAM_BOT_USERNAME=gpoint_test_bot EROS_ENABLED=true GPOINT_CHAT_POLICY_TENANT_ID=11111111-1111-4111-8111-111111111111';
export default defineConfig({
  testDir: './tests/user-referral-stage-b', testMatch: 'user-referral-stage-b.spec.ts', timeout: 60000,
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:5187' },
  webServer: [
    { command: `cd apps/api && ${flags} API_HOST=127.0.0.1 API_PORT=3017 node --import tsx test/user-referral-server.ts`, url: 'http://127.0.0.1:3017/health/live', reuseExistingServer: false },
    { command: 'cd apps/miniapp && VITE_API_URL=http://127.0.0.1:3017 ./node_modules/.bin/vite --host 127.0.0.1 --port 5187 --strictPort', url: 'http://127.0.0.1:5187', reuseExistingServer: false },
  ],
});
