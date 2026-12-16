import { test, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
import { mkdir } from 'node:fs/promises';

const botToken = 'local-referral-test-token';
function signedInit(id: number, start?: string) {
  const values = new URLSearchParams({ auth_date: String(Math.floor(Date.now()/1000)), user: JSON.stringify({ id, first_name: 'Local test' }) });
  if (start) values.set('start_param', start);
  const data = [...values.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => k+'='+v).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  values.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
  return values.toString();
}
test('isolated signed Telegram attribution and reward appear in the app', async ({ browser }) => {
  const db = new PrismaClient();
  const id = Math.floor(Date.now()/1000) * 1000;
  const open = async (telegramId: number, start?: string) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.route('https://telegram.org/js/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript', body: 'window.Telegram={WebApp:{ready(){},initData:' + JSON.stringify(signedInit(telegramId, start)) + '}};' }));
    await page.goto('/');
    await page.getByRole('button', { name: 'Мне 18+' }).click();
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Invite friends' }).click();
    return { context, page };
  };
  try {
    const a = await open(id);
    await expect(a.page.getByRole('button', { name: 'Copy link' })).toBeEnabled();
    const inviter = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(id) }, include: { referralCode: true } });
    const b = await open(id+1, 'ref_' + inviter.referralCode!.code);
    const referred = await db.user.findUniqueOrThrow({ where: { telegramUserId: BigInt(id+1) } });
    await a.page.reload();
    await a.page.getByRole('button', { name: 'Profile', exact: true }).click();
    await a.page.getByRole('button', { name: 'Invite friends' }).click();
    await expect(a.page.getByText('Pending', { exact: true })).toBeVisible();
    await run(process.execPath, ['--import', 'tsx', 'test/user-referral-exchanges.ts', referred.id], {
      cwd: 'apps/api', env: { ...process.env, NODE_ENV: 'test', GPOINT_REFERRAL_TEST_MODE: 'true', GPOINT_REFERRAL_ATTRIBUTION: 'true', GPOINT_REFERRAL_REWARDS: 'true' },
    });
    await a.page.reload();
    await a.page.getByRole('button', { name: 'Profile', exact: true }).click();
    await a.page.getByRole('button', { name: 'Invite friends' }).click();
    await expect(a.page.getByText('Reward added', { exact: true })).toBeVisible();
    const dir = process.env.USER_REFERRAL_SCREENSHOT_DIR ?? 'test-results/user-referral-stage-b';
    await mkdir(dir, { recursive: true });
    await a.page.screenshot({ path: dir + '/signed-referral-reward.png', fullPage: true });
    await b.context.close(); await a.context.close();
  } finally { await db.$disconnect(); }
});
