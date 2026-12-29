import { Body, Controller, Headers, NotFoundException, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PLUS_PLAN, PREMIUM_TIER_PLAN } from './premium-plans.js';

const db = new PrismaClient();

export function adminReportAllowed(id: unknown, configured: string | undefined): boolean {
  return typeof id === 'string' && /^[1-9]\d{0,15}$/.test(id) &&
    typeof configured === 'string' && /^[1-9]\d{0,15}$/.test(configured) && id === configured;
}

// The existing OWNER configuration contains GPoint user IDs, not Telegram IDs.
export function singleAdminOwnerId(configured: string | undefined): string | null {
  const values = (configured ?? '').split(',').map(value => value.trim()).filter(Boolean);
  return values.length === 1 && /^[A-Za-z0-9_-]{1,64}$/.test(values[0]) ? values[0] : null;
}

export function validAdminReportSecret(value: string | undefined, expected: string | undefined) {
  if (!value || !expected) return false;
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Reporting days follow Moscow time. The database stores Prisma DateTime in UTC.
export function reportDayStart(now: Date): Date {
  const offset = 3 * 60 * 60 * 1000;
  return new Date(Math.floor((now.getTime() + offset) / 86400000) * 86400000 - offset);
}

export type AdminReport = {
  users: bigint; newUsers: bigint; activeUsers: bigint; models: bigint; newModels: bigint; activeModels: bigint;
  trials: bigint; trialUsers: bigint; converted: bigint;
  dialogs: bigint; activeDialogs: bigint; plus: bigint; premium: bigint; paymentsToday: bigint;
};

export function formatAdminReport(r: AdminReport, now = new Date()): string {
  const n = (v: bigint) => v.toLocaleString('ru-RU');
  const conversion = r.trialUsers > 0n ? (Number(r.converted) / Number(r.trialUsers) * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%' : '—';
  const date = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' }).format(now);
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  return [
    '📊 <b>GPoint · Сводка</b>',
    date + ' · ' + time + ' МСК',
    '',
    '👥 <b>Аудитория</b>',
    'Пользователи — ' + n(r.users),
    'Заходили сегодня — ' + n(r.activeUsers),
    'Новых сегодня — ' + n(r.newUsers),
    '',
    'Модели — ' + n(r.models),
    'Заходили сегодня — ' + n(r.activeModels),
    'Новых сегодня — ' + n(r.newModels),
    '',
    '🎟 <b>Бесплатный период</b>',
    'Получили триал — ' + n(r.trialUsers),
    'Активных триалов — ' + n(r.trials),
    'Перешли на оплату — ' + n(r.converted),
    '<b>Конверсия — ' + conversion + '</b>',
    '',
    '💬 <b>Диалоги</b>',
    'Всего — ' + n(r.dialogs),
    'Сегодня — ' + n(r.activeDialogs),
    '',
    '⭐ <b>Подписки и платежи</b>',
    'Plus — ' + n(r.plus),
    'Premium — ' + n(r.premium),
    'Платежей сегодня — ' + n(r.paymentsToday),
  ].join('\n');
}

export async function loadAdminReport(now = new Date()): Promise<AdminReport> {
  const day = reportDayStart(now);
  const rows = await db.$queryRaw<AdminReport[]>`
    WITH real_users AS (
      SELECT id, "createdAt", "lastSeenAt" FROM "User" WHERE "telegramUserId" > 0
    ), real_models AS (
      SELECT c.id, c."createdAt" FROM "Creator" c
      JOIN "CreatorProfile" p ON p."creatorId" = c.id
      WHERE p.status = 'APPROVED' AND NOT p."isTestPersona"
    ), trials AS (
      SELECT l."userId", min(coalesce(l."effectiveAt", l."createdAt")) AS started
      FROM "AccessRewardLedger" l JOIN real_users u ON u.id = l."userId"
      WHERE l."entryType" IN ('INITIAL_TRIAL_GRANTED', 'PUBLIC_LAUNCH_TRIAL_GRANTED')
      GROUP BY l."userId"
    ), paid_periods AS (
      SELECT s."userId", s."planVersion", p."startsAt", p."endsAt"
      FROM "PremiumSubscriptionPeriod" p JOIN "PremiumSubscription" s ON s.id = p."subscriptionId"
      JOIN real_users u ON u.id = s."userId"
      WHERE p."refundedAt" IS NULL AND s."authorizationEnvironment" = 'production'
    ), dialog_events AS (
      SELECT 'eros:' || r."sessionId" AS id, r."updatedAt" AS at
      FROM "PointsReservation" r JOIN real_users u ON u.id = r."userId"
      JOIN real_models m ON m.id = r."creatorId"
      WHERE r.status = 'COMMITTED' AND r."sessionId" IS NOT NULL
      UNION ALL
      SELECT 'eros:' || a."sessionId", a."completedAt"
      FROM "CreatorRevenueActivity" a JOIN real_users u ON u.id = a."userId"
      JOIN real_models m ON m.id = a."creatorId"
      UNION ALL
      SELECT 'legacy:' || a."sourceAgataConversationId", a."occurredAt" AT TIME ZONE 'UTC'
      FROM "GpointLegacyMessageArchive" a JOIN real_users u ON u.id = a."userId"
      JOIN real_models m ON m.id = a."creatorId"
      WHERE lower(a.role) = 'user' AND a."deletedAt" IS NULL
    )
    SELECT
      (SELECT count(*) FROM real_users) AS users,
      (SELECT count(*) FROM real_users WHERE "createdAt" >= ${day}::timestamp AND "createdAt" <= ${now}::timestamp) AS "newUsers",
      (SELECT count(*) FROM real_users WHERE "lastSeenAt" >= ${day}::timestamp AND "lastSeenAt" <= ${now}::timestamp) AS "activeUsers",
      (SELECT count(*) FROM real_models) AS models,
      (SELECT count(*) FROM real_models WHERE "createdAt" >= ${day}::timestamp AND "createdAt" <= ${now}::timestamp) AS "newModels",
      (SELECT count(*) FROM real_models m WHERE EXISTS (
        SELECT 1 FROM "CreatorOwner" o JOIN real_users u ON u.id = o."userId"
        WHERE o."creatorId" = m.id AND o.role = 'OWNER' AND u."lastSeenAt" >= ${day}::timestamp
        AND u."lastSeenAt" <= ${now}::timestamp)) AS "activeModels",
      (SELECT count(*) FROM "UserAccessEntitlement" e JOIN real_users u ON u.id = e."userId"
        WHERE (e."subscriptionEndsAt" IS NULL OR e."subscriptionEndsAt" <= ${now}::timestamp)
        AND NOT EXISTS (SELECT 1 FROM paid_periods p WHERE p."userId" = e."userId"
          AND p."startsAt" <= ${now}::timestamp AND p."endsAt" > ${now}::timestamp)
        AND greatest(0, e."freeSeconds" - floor(greatest(0, extract(epoch FROM
          (${now}::timestamp - greatest(e."accountedAt", coalesce(e."subscriptionEndsAt", e."accountedAt"))))))) > e."referralSeconds") AS trials,
      (SELECT count(*) FROM trials) AS "trialUsers",
      (SELECT count(*) FROM trials c WHERE EXISTS (SELECT 1 FROM paid_periods p
        WHERE p."userId" = c."userId" AND p."startsAt" >= c.started AND p."startsAt" <= ${now}::timestamp)) AS converted,
      (SELECT count(DISTINCT id) FROM dialog_events) AS dialogs,
      (SELECT count(DISTINCT id) FROM dialog_events WHERE at >= ${day}::timestamp AND at <= ${now}::timestamp) AS "activeDialogs",
      (SELECT count(DISTINCT "userId") FROM paid_periods WHERE "planVersion" = ${PLUS_PLAN}
        AND "startsAt" <= ${now}::timestamp AND "endsAt" > ${now}::timestamp) AS plus,
      (SELECT count(DISTINCT "userId") FROM paid_periods WHERE "planVersion" = ${PREMIUM_TIER_PLAN}
        AND "startsAt" <= ${now}::timestamp AND "endsAt" > ${now}::timestamp) AS premium,
      (SELECT count(*) FROM "TelegramStarsPayment" p JOIN real_users u ON u.id = p."userId"
        WHERE p."paidAt" >= ${day}::timestamp AND p."paidAt" <= ${now}::timestamp AND p.currency = 'XTR') AS "paymentsToday"
  `;
  if (!rows[0]) throw new Error('ADMIN_REPORT_UNAVAILABLE');
  return rows[0];
}

@Controller('internal/telegram')
export class TelegramAdminReportController {
  @Post('admin-summary')
  async summary(@Headers() headers: Record<string, string | undefined>, @Body() body: { telegramUserId?: unknown }) {
    if (!validAdminReportSecret(headers['x-telegram-webhook-secret'], process.env.TELEGRAM_WEBHOOK_SECRET)) throw new UnauthorizedException();
    const ownerId = singleAdminOwnerId(process.env.GPOINT_CODEX_OWNER_USER_IDS);
    if (!ownerId || typeof body?.telegramUserId !== 'string' || !/^[1-9]\d{0,15}$/.test(body.telegramUserId)) throw new NotFoundException();
    let owner: { telegramUserId: bigint } | null;
    try { owner = await db.user.findUnique({ where: { id: ownerId }, select: { telegramUserId: true } }); }
    catch { throw new ServiceUnavailableException(); }
    if (!adminReportAllowed(body.telegramUserId, owner?.telegramUserId.toString())) throw new NotFoundException();
    try { return { text: formatAdminReport(await loadAdminReport()), parseMode: 'HTML' }; }
    catch { throw new ServiceUnavailableException(); }
  }
}
