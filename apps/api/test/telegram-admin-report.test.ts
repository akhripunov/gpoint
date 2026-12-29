import test from 'node:test';
import assert from 'node:assert/strict';
import { adminReportAllowed, singleAdminOwnerId, validAdminReportSecret, reportDayStart, formatAdminReport, TelegramAdminReportController } from '../src/telegram-admin-report.js';

test('admin access requires one exact numeric owner and a valid internal secret', async () => {
  for (const [id, configured] of [['123', undefined], ['123', ''], ['123', '123,456'], ['456', '123'], [123, '123'], ['0123', '0123']] as const)
    assert.equal(adminReportAllowed(id, configured), false);
  assert.equal(adminReportAllowed('123', '123'), true);
  assert.equal(singleAdminOwnerId('owner_1'), 'owner_1');
  for (const value of [undefined, '', 'owner_1,owner_2', 'bad id']) assert.equal(singleAdminOwnerId(value), null);
  assert.equal(validAdminReportSecret('secret', 'secret'), true);
  assert.equal(validAdminReportSecret('secreu', 'secret'), false);
  assert.equal(validAdminReportSecret(undefined, undefined), false);
  const oldSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const oldOwner = process.env.GPOINT_CODEX_OWNER_USER_IDS;
  try {
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-secret';
    process.env.GPOINT_CODEX_OWNER_USER_IDS = '';
    const controller = new TelegramAdminReportController();
    await assert.rejects(controller.summary({}, { telegramUserId: '123' }), { status: 401 });
    await assert.rejects(controller.summary({ 'x-telegram-webhook-secret': 'test-secret' }, { telegramUserId: '456' }), { status: 404 });
  } finally {
    if (oldSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET; else process.env.TELEGRAM_WEBHOOK_SECRET = oldSecret;
    if (oldOwner === undefined) delete process.env.GPOINT_CODEX_OWNER_USER_IDS; else process.env.GPOINT_CODEX_OWNER_USER_IDS = oldOwner;
  }
});

test('Moscow day and empty conversion are explicit', () => {
  assert.equal(reportDayStart(new Date('2026-12-28T20:59:59Z')).toISOString(), '2026-12-27T21:00:00.000Z');
  assert.equal(reportDayStart(new Date('2026-12-28T21:00:00Z')).toISOString(), '2026-12-28T21:00:00.000Z');
  const r = { users: 10n, newUsers: 1n, activeUsers: 3n, models: 2n, newModels: 1n, activeModels: 1n, trials: 0n, trialUsers: 0n, converted: 0n, dialogs: 5n, activeDialogs: 2n, plus: 1n, premium: 0n, paymentsToday: 1n };
  assert.match(formatAdminReport(r), /Конверсия — —/);
  const report = formatAdminReport({ ...r, trials: 2n, trialUsers: 4n, converted: 1n }, new Date('2026-12-29T04:21:00Z'));
  assert.match(report, /29 декабря · 07:21 МСК/);
  assert.match(report, /👥 <b>Аудитория<\/b>/);
  assert.match(report, /Модели — 2\nЗаходили сегодня — 1\nНовых сегодня — 1/);
  assert.match(report, /Получили триал — 4\nАктивных триалов — 2\nПерешли на оплату — 1/);
  assert.match(report, /<b>Конверсия — 25%<\/b>/);
  assert.match(report, /💬 <b>Диалоги<\/b>/);
  assert.match(report, /⭐ <b>Подписки и платежи<\/b>/);
});
