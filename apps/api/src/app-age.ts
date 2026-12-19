import { BadRequestException, Body, Controller, Get, Headers, Post, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { withOptionalCreatorPolicyNotice } from './creator-policy-notice.js';
import { creatorServiceNotice } from './creator-messages.js';
import { resolveSession } from './session.js';

import { appAgeState, attestAppAge } from './app-age-store.js';
const db = new PrismaClient();

function appUser(headers: Record<string, string | undefined>) {
  const id = resolveSession(headers.authorization?.replace(/^Bearer\s+/i, ''));
  if (!id) throw new UnauthorizedException();
  return id;
}

@Controller('app-age')
export class AppAgeController {
  @Get('state') async state(@Headers() headers: Record<string, string | undefined>) {
    const id = appUser(headers);
    return withOptionalCreatorPolicyNotice(id, await appAgeState(db, id), creatorServiceNotice);
  }
  @Post('self-attest') async attest(@Headers() headers: Record<string, string | undefined>, @Body() body: { confirmed18Plus?: unknown }) {
    const id = appUser(headers);
    return withOptionalCreatorPolicyNotice(id, await attestAppAge(db, id, body?.confirmed18Plus), creatorServiceNotice);
  }
}

@Controller('internal/telegram')
export class TelegramAppAgeController {
  @Post('app-age') async age(@Headers() headers: Record<string, string | undefined>, @Body() body: { telegramUserId?: unknown; confirmed18Plus?: unknown }) {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret || headers['x-telegram-webhook-secret'] !== secret) throw new UnauthorizedException();
    if (typeof body?.telegramUserId !== 'string' || !/^[1-9][0-9]{0,15}$/.test(body.telegramUserId)) throw new BadRequestException();
    const user = await db.user.upsert({ where: { telegramUserId: BigInt(body.telegramUserId) }, update: {}, create: { telegramUserId: BigInt(body.telegramUserId) } });
    return body.confirmed18Plus === true ? attestAppAge(db, user.id, true) : appAgeState(db, user.id);
  }
}
