import { timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, Controller, Headers, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

type SupportEvent = {
  chatId: string; senderId: string; messageId: number; chatType: string;
  topicId?: number; text?: string; action: 'OPEN' | 'PAYMENT' | 'MESSAGE' | 'CLOSE';
};
type TelegramCall = (method: string, body: Record<string, unknown>) => Promise<unknown>;
export const SUPPORT_BOT_USERNAME = 'gpointhelpbot';

export function supportConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const group = env.GPOINT_SUPPORT_GROUP_ID ?? '';
  const operators = (env.GPOINT_SUPPORT_OPERATOR_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (env.GPOINT_SUPPORT_ENABLED !== 'true' || !env.GPOINT_SUPPORT_BOT_TOKEN ||
      env.GPOINT_SUPPORT_BOT_TOKEN === env.TELEGRAM_BOT_TOKEN || !/^-[1-9]\d+$/.test(group) ||
      !operators.length || operators.some(id => !/^[1-9]\d*$/.test(id))) return null;
  return { group, operators: new Set(operators) };
}

function validSecret(value: string | undefined, expected: string | undefined) {
  if (!value || !expected) return false;
  const a = Buffer.from(value), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

let supportBotVerified: Promise<void> | undefined;
async function telegramSupportApi(method: string, body: Record<string, unknown>) {
  const token = process.env.GPOINT_SUPPORT_BOT_TOKEN;
  if (!token) throw new Error('SUPPORT_BOT_UNAVAILABLE');
  const request = async (name: string, payload: Record<string, unknown>) => {
    const response = await fetch(`https://api.telegram.org/bot${token}/${name}`, {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(8000),
    });
    const result = await response.json() as { ok?: boolean; result?: unknown };
    if (!response.ok || !result.ok) throw new Error('SUPPORT_TELEGRAM_FAILED');
    return result.result;
  };
  supportBotVerified ??= request('getMe', {}).then(result => {
    if ((result as { username?: string })?.username?.toLowerCase() !== SUPPORT_BOT_USERNAME)
      throw new Error('SUPPORT_BOT_IDENTITY_MISMATCH');
  }).catch(error => { supportBotVerified = undefined; throw error; });
  await supportBotVerified;
  return request(method, body);
}

// Telegram does not offer idempotency keys for topic creation or sending.
// An uncertain response is quarantined for operator reconciliation.
export async function processSupportEvent(db: PrismaClient, event: SupportEvent, call: TelegramCall,
  env: NodeJS.ProcessEnv = process.env) {
  const config = supportConfiguration(env);
  if (!config) throw new NotFoundException();
  if (!event || !/^[1-9]\d*$/.test(event.senderId ?? '') || !Number.isSafeInteger(event.messageId) || event.messageId < 1 ||
      !['OPEN','PAYMENT','MESSAGE','CLOSE'].includes(event.action) ||
      (event.text !== undefined && (typeof event.text !== 'string' || event.text.length > 3800))) throw new BadRequestException();

  const privateChat = event.chatType === 'private' && event.chatId === event.senderId && event.topicId === undefined;
  const operator = event.chatType === 'supergroup' && event.chatId === config.group &&
    config.operators.has(event.senderId) && Number.isSafeInteger(event.topicId) && event.topicId! > 0;
  if ((!privateChat && !operator) || (privateChat && event.action === 'CLOSE') ||
      (operator && !['MESSAGE','CLOSE'].includes(event.action))) return { status: 'IGNORED' };

  const sourceKey = event.chatId + ':' + event.messageId;
  const prior = await db.telegramSupportMessage.findUnique({ where: { sourceKey }, include: { ticket: true } });
  if (prior?.ticket.status === 'CLOSED') return { status: 'DUPLICATE' };
  let ticket;
  let opened = false;
  if (prior) {
    ticket = prior.ticket;
  } else if (privateChat) {
    ticket = await db.telegramSupportTicket.findUnique({ where: { openUserId: event.senderId } });
    if (!ticket && !['OPEN','PAYMENT'].includes(event.action) && !event.text?.trim()) return { status: 'IGNORED' };
    if (!ticket) {
      opened = true;
      // Upsert on the unique openUserId serializes concurrent opens.
      ticket = await db.telegramSupportTicket.upsert({ where: { openUserId: event.senderId }, update: {},
        create: { openUserId: event.senderId, telegramUserId: event.senderId, groupId: config.group,
          category: event.action === 'PAYMENT' ? 'PAYMENT' : 'GENERAL' } });
    }
  } else {
    ticket = await db.telegramSupportTicket.findUnique({ where: { groupId_topicId: { groupId: config.group, topicId: event.topicId! } } });
    if (!ticket || ticket.status !== 'OPEN') return { status: 'IGNORED' };
  }
  if (ticket.groupId !== config.group || ticket.status !== 'OPEN') return { status: 'IGNORED' };

  if (event.action === 'CLOSE') {
    const ticketId = ticket.id;
    await db.$transaction(async tx => {
      const changed = await tx.telegramSupportTicket.updateMany({ where: { id: ticketId, status: 'OPEN' },
        data: { status: 'CLOSED', openUserId: null, closedAt: new Date() } });
      if (changed.count) await tx.telegramSupportMessage.create({ data: { ticketId, sourceKey, senderId: event.senderId,
        senderRole: 'SYSTEM', text: 'Обращение закрыто.' } });
    });
  } else if (event.text?.trim() || (privateChat && ['OPEN','PAYMENT'].includes(event.action))) {
    await db.telegramSupportMessage.upsert({ where: { sourceKey }, update: {},
      create: { ticketId: ticket.id, sourceKey, senderId: event.senderId,
        senderRole: privateChat ? 'USER' : 'OPERATOR', text: event.text?.trim() || (event.action === 'PAYMENT' ? 'Обращение по платежу' : 'Новое обращение') } });
  }

  if (ticket.topicState === 'PENDING') {
    const claimed = await db.telegramSupportTicket.updateMany({ where: { id: ticket.id, topicState: 'PENDING' }, data: { topicState: 'CREATING' } });
    if (claimed.count) {
      try {
        const result = await call('createForumTopic', { chat_id: config.group, name: (ticket.category === 'PAYMENT' ? 'Payment ' : 'Support ') + ticket.id.slice(-10) }) as { message_thread_id?: number };
        if (!Number.isSafeInteger(result?.message_thread_id) || result.message_thread_id! <= 0) throw new Error('INVALID_TOPIC');
        ticket = await db.telegramSupportTicket.update({ where: { id: ticket.id }, data: { topicId: result.message_thread_id, topicState: 'READY' } });
      } catch {
        await db.telegramSupportTicket.update({ where: { id: ticket.id }, data: { topicState: 'UNKNOWN' } });
        console.warn('SUPPORT_TOPIC_RECONCILIATION_REQUIRED', { ticketId: ticket.id });
        return { status: 'NEEDS_REVIEW', ticketId: ticket.id };
      }
    } else return { status: 'PENDING', ticketId: ticket.id };
  }
  if (ticket.topicState !== 'READY' || !ticket.topicId) return { status: 'NEEDS_REVIEW', ticketId: ticket.id };

  if (!await deliverSupportMessages(db, ticket, call)) return { status: 'NEEDS_REVIEW', ticketId: ticket.id };
  return { status: 'ACCEPTED', ticketId: ticket.id, opened };
}

type SupportDestination = { id: string; groupId: string; topicId: number | null; telegramUserId: string };
async function deliverSupportMessages(db: PrismaClient, ticket: SupportDestination, call: TelegramCall) {
  if (!ticket.topicId) return false;
  if (await db.telegramSupportMessage.count({ where: { ticketId: ticket.id, deliveryState: { in: ['UNKNOWN', 'SENDING'] } } })) return false;
  const pending = await db.telegramSupportMessage.findMany({ where: { ticketId: ticket.id, deliveryState: 'PENDING' }, orderBy: { createdAt: 'asc' } });
  for (const message of pending) {
    const claim = await db.telegramSupportMessage.updateMany({ where: { id: message.id, deliveryState: 'PENDING' }, data: { deliveryState: 'SENDING' } });
    if (!claim.count) continue;
    try {
      if (message.senderRole === 'USER') {
        await call('sendMessage', { chat_id: ticket.groupId, message_thread_id: ticket.topicId,
          text: 'Клиент:\n' + message.text });
      } else {
        await call('sendMessage', { chat_id: ticket.telegramUserId,
          text: message.senderRole === 'SYSTEM' ? message.text : 'Поддержка:\n' + message.text });
      }
      await db.telegramSupportMessage.update({ where: { id: message.id }, data: { deliveryState: 'SENT' } });
    } catch {
      await db.telegramSupportMessage.update({ where: { id: message.id }, data: { deliveryState: 'UNKNOWN' } });
      console.warn('SUPPORT_MESSAGE_RECONCILIATION_REQUIRED', { messageId: message.id });
      return false;
    }
  }
  return true;
}

export async function recoverSupportMessages(db: PrismaClient, call: TelegramCall = telegramSupportApi) {
  const config = supportConfiguration();
  if (!config) return;
  const tickets = await db.telegramSupportTicket.findMany({ where: { groupId: config.group, topicState: 'READY',
    AND: [{ messages: { some: { deliveryState: 'PENDING' } } },
      { messages: { none: { deliveryState: { in: ['UNKNOWN', 'SENDING'] } } } }] }, take: 100, orderBy: { createdAt: 'asc' } });
  for (const ticket of tickets) await deliverSupportMessages(db, ticket, call);
}

const db = new PrismaClient();
@Controller('internal/telegram')
export class TelegramSupportController {
  @Post('support')
  async ingest(@Headers() headers: Record<string, string | undefined>, @Body() event: SupportEvent) {
    if (!validSecret(headers['x-telegram-webhook-secret'], process.env.TELEGRAM_WEBHOOK_SECRET)) throw new UnauthorizedException();
    return processSupportEvent(db, event, telegramSupportApi);
  }
}

export function startSupportRecovery() {
  if (!supportConfiguration()) return () => {};
  let running = false;
  const recover = async () => {
    if (running) return;
    running = true;
    try { await recoverSupportMessages(db); }
    catch { console.warn('SUPPORT_RECOVERY_FAILED'); }
    finally { running = false; }
  };
  void recover();
  const timer = setInterval(() => { void recover(); }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
