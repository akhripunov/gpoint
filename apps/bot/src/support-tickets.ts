import { Bot, type Context } from 'grammy';

const SUPPORT_BOT_USERNAME = 'gpointhelpbot';

export function supportTicketsConfigured(env: NodeJS.ProcessEnv = process.env) {
  const operators = (env.GPOINT_SUPPORT_OPERATOR_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  return env.GPOINT_SUPPORT_ENABLED === 'true' && Boolean(env.GPOINT_SUPPORT_BOT_TOKEN) &&
    env.GPOINT_SUPPORT_BOT_TOKEN !== env.TELEGRAM_BOT_TOKEN && /^-[1-9]\d+$/.test(env.GPOINT_SUPPORT_GROUP_ID ?? '') &&
    operators.length > 0 && operators.every(id => /^[1-9]\d*$/.test(id));
}

export function registerSupportTickets(bot: Bot, options: { url?: string; secret?: string; env?: NodeJS.ProcessEnv }) {
  const env = options.env ?? process.env;
  if (!supportTicketsConfigured(env) || !options.url || !options.secret) return false;
  const group = env.GPOINT_SUPPORT_GROUP_ID!;
  async function forward(ctx: Context, action: 'OPEN' | 'PAYMENT' | 'MESSAGE' | 'CLOSE', text?: string) {
    const message = ctx.message, from = ctx.from, chat = ctx.chat;
    if (!message || !from || !chat || from.is_bot) return;
    const event = { chatId: String(chat.id), senderId: String(from.id), chatType: chat.type,
      messageId: message.message_id, topicId: message.message_thread_id, action, text };
    let response: Response;
    try {
      response = await fetch(options.url!, { method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': options.secret! },
        body: JSON.stringify(event), signal: AbortSignal.timeout(30000) });
    } catch { throw new Error('SUPPORT_INGEST_FAILED'); }
    if (!response.ok) throw new Error('SUPPORT_INGEST_FAILED');
    const result = await response.json() as { status: string; opened?: boolean };
    if (chat.type === 'private' && (action === 'OPEN' || action === 'PAYMENT' || result.opened)) {
      if (result.status === 'ACCEPTED' || result.status === 'DUPLICATE') {
        await ctx.reply('Обращение принято. Напишите ваш вопрос в этот чат.');
      } else {
        await ctx.reply('Обращение сохранено, но доставка требует проверки. Попробуйте позже.');
      }
    }
  }
  const commandText = (match: unknown) => typeof match === 'string' ? match.trim().slice(0, 3800) || undefined : undefined;
  bot.command('support', ctx => ctx.chat.type === 'private' ? forward(ctx, 'OPEN', commandText(ctx.match)) : undefined);
  bot.command('paysupport', ctx => ctx.chat.type === 'private' ? forward(ctx, 'PAYMENT', commandText(ctx.match)) : undefined);
  bot.command('close', ctx => String(ctx.chat.id) === group && ctx.message?.message_thread_id
    ? forward(ctx, 'CLOSE') : undefined);
  bot.on('message:text', async (ctx, next) => {
    if (ctx.message.text.startsWith('/')) return next();
    if (ctx.chat.type === 'private' || (ctx.chat.type === 'supergroup' && String(ctx.chat.id) === group && ctx.message.message_thread_id)) {
      await forward(ctx, 'MESSAGE', ctx.message.text.slice(0, 3800));
      return;
    }
    return next();
  });
  return true;
}

// The support account is separate from the main GPoint bot.
export async function startDedicatedSupportBot(options: { url?: string; secret?: string; onReady: (ready: boolean) => void }) {
  const env = process.env;
  if (!supportTicketsConfigured(env) || !options.url || !options.secret) throw new Error('SUPPORT_CONFIGURATION_INVALID');
  const bot = new Bot(env.GPOINT_SUPPORT_BOT_TOKEN!);
  const identity = await bot.api.getMe();
  if (identity.username?.toLowerCase() !== SUPPORT_BOT_USERNAME) throw new Error('SUPPORT_BOT_IDENTITY_MISMATCH');
  const group = env.GPOINT_SUPPORT_GROUP_ID!;
  const [chat, membership] = await Promise.all([bot.api.getChat(group), bot.api.getChatMember(group, identity.id)]);
  if (chat.type !== 'supergroup' || !chat.is_forum ||
      !(membership.status === 'creator' || (membership.status === 'administrator' && membership.can_manage_topics && membership.can_post_messages !== false)))
    throw new Error('SUPPORT_GROUP_CONFIGURATION_INVALID');
  bot.command('start', ctx => ctx.reply('Поддержка GPoint. Напишите ваш вопрос сюда. Для обращения по оплате используйте /paysupport.'));
  registerSupportTickets(bot, options);
  bot.catch(error => {
    if (error.error instanceof Error && error.error.message === 'SUPPORT_INGEST_FAILED') throw error;
    console.error('[GPoint] Support update failed', { updateId: error.ctx.update.update_id });
  });
  await bot.start({ allowed_updates: ['message'], onStart: () => options.onReady(true) });
}
