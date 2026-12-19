import { Api, Bot, InlineKeyboard } from 'grammy';
import { forwardCodexStart } from './codex-start.js';
import { startBotReadinessServer } from './bot-readiness.js';
import { telegramInternalUrl } from './telegram-api-url.js';
import { allowedTelegramUpdates, answerTelegramStarsPreCheckout, createTelegramStarsTestInvoice, forwardTelegramStarsPayment, reconcileTelegramStarsTransactions, submitTelegramStarsTransaction } from './telegram-stars.js';

const production = process.env.NODE_ENV === 'production';
const starsTestMode = !production && process.env.GPOINT_TELEGRAM_STARS_TEST_MODE === 'true';
const token = starsTestMode ? process.env.GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN;
const ingestUrl = telegramInternalUrl('update', { baseUrl: process.env.GPOINT_INGEST_URL, production, testMode: starsTestMode });
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
const publicAppUrl = process.env.PUBLIC_APP_URL;
const releaseSha = process.env.RELEASE_SHA;
const mainMiniAppUrl = 'https://t.me/gpointappbot?startapp';

function miniAppLaunchUrl(url: string) {
  const launchUrl = new URL(url);
  if (/^[a-f0-9]{40}$/i.test(releaseSha ?? '')) launchUrl.searchParams.set('v', releaseSha!);
  return launchUrl.toString();
}

if (!token) {
  console.error(starsTestMode ? 'GPOINT_TELEGRAM_STARS_TEST_BOT_TOKEN is required' : 'TELEGRAM_BOT_TOKEN is required');
  process.exitCode = 1;
} else if (!ingestUrl) {
  console.error('GPOINT_INGEST_URL must be HTTPS in production and point to /api/internal/telegram/update');
  process.exitCode = 1;
} else if (!publicAppUrl) {
  console.error('PUBLIC_APP_URL is required for the Mini App deployment');
  process.exitCode = 1;
} else {
  const bot = new Bot(token, { client: { environment: starsTestMode ? 'test' : 'prod' } });
  const starsRecoveryApi = starsTestMode ? new Api(token, { environment: 'test', timeoutSeconds: 10 }) : null;
  const starsCheckoutApi = starsTestMode ? new Api(token, { environment: 'test', timeoutSeconds: 4 }) : null;
  let pollingStarted = false;
  const readinessServer = startBotReadinessServer(() => pollingStarted && bot.isRunning());
  const launchUrl = miniAppLaunchUrl(mainMiniAppUrl);
  const openKeyboard = starsTestMode
    ? new InlineKeyboard().webApp('Open GPoint', miniAppLaunchUrl(publicAppUrl))
    : new InlineKeyboard().url('Open GPoint', launchUrl);

  const menuLaunchUrl = miniAppLaunchUrl(publicAppUrl);
  void bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Open GPoint', web_app: { url: menuLaunchUrl } } })
    .then(() => console.info('[GPoint] Telegram Mini App menu button synchronized', { releaseShaPresent: Boolean(releaseSha) }))
    .catch(error => console.error('[GPoint] Telegram Mini App menu button sync failed', { reason: error instanceof Error ? error.message : 'UNKNOWN' }));

  const appAge = async (telegramUserId: number, confirmed18Plus = false) => {
    const url = telegramInternalUrl('app-age', { baseUrl: process.env.GPOINT_INGEST_URL, production, testMode: starsTestMode });
    if (!url || !webhookSecret) throw Error('APP_AGE_UNAVAILABLE');
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': webhookSecret },
      body: JSON.stringify({ telegramUserId: String(telegramUserId), confirmed18Plus }) });
    if (!response.ok) throw Error('APP_AGE_UNAVAILABLE');
    return await response.json() as { eligible: boolean; selfAttestationAllowed: boolean };
  };
  const showAge = async (reply: (text: string, options?: any) => Promise<unknown>, allowed: boolean, ru: boolean) => {
    await reply(allowed
      ? (ru ? 'Подтвердите, что вам есть 18 лет.' : 'Confirm that you are at least 18.')
      : (ru ? 'Доступ пока недоступен.' : 'Access is currently unavailable.'),
      allowed ? { reply_markup: new InlineKeyboard().text(ru ? 'Мне 18+' : 'I am 18+', 'gpoint_age_18') } : {});
  };
  bot.callbackQuery('gpoint_age_18', async ctx => {
    if (ctx.chat?.type !== 'private') { await ctx.answerCallbackQuery(); return; }
    try {
      const age = await appAge(ctx.from.id, true);
      await ctx.answerCallbackQuery();
      if (age.eligible) await ctx.reply('Welcome to GPoint.', { reply_markup: openKeyboard });
      else await showAge(ctx.reply.bind(ctx), age.selfAttestationAllowed, ctx.from.language_code === 'ru');
    } catch { await ctx.answerCallbackQuery({ text: 'Please try again.' }).catch(() => undefined); }
  });

  bot.command('start', async ctx => {
    const payload = typeof ctx.match === 'string' ? ctx.match.trim() : '';
    if (payload.startsWith('codex_')) {
      const result = await forwardCodexStart(payload, ctx.chat, ctx.from);
      await ctx.reply(result.approved
        ? 'Codex is authorized. Return to Codex to finish connecting.'
        : 'Could not authorize Codex. Return to Codex and request a new link.');
      return;
    }
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    try {
      const age = await appAge(ctx.from.id);
      if (!age.eligible) { await showAge(ctx.reply.bind(ctx), age.selfAttestationAllowed, ctx.from.language_code === 'ru'); return; }
      await ctx.reply('Welcome to GPoint — a creator-first feed.', { reply_markup: openKeyboard });
    } catch { await ctx.reply('Could not check your age status. Please try /start again.'); }
  });

  const forward = async (update: any) => {
    if (!webhookSecret) return;
    const message = update.channel_post ?? update.edited_channel_post;
    // Hide the previously approved revision before a potentially slow legacy
    // download. Smart Import journals the edit directly and needs no download.
    const smartImport = process.env.GPOINT_SMART_IMPORT_ENABLED === 'true' && process.env.GPOINT_IMPORT_SCOPE === 'consented-channels-v1';
    if (update.edited_channel_post && !smartImport) {
      const invalidated = await fetch(ingestUrl, { method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': webhookSecret },
        body: JSON.stringify({ edited_channel_post: { ...message, mediaDownloadFailed: true } }),
      });
      if (!invalidated.ok) throw Error('TELEGRAM_INGEST_FAILED');
    }
    try {
      const media = message?.video?.file_id ?? message?.document?.file_id ?? message?.photo?.at(-1)?.file_id;
      if (media && message && !smartImport) {
        const file = await bot.api.getFile(media);
        if (file.file_path) {
          let response: Response | undefined;
          for (let attempt = 0; attempt < 2; attempt += 1) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 15000);
            try {
              response = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, { signal: controller.signal });
              if (response.ok) break;
            } catch { response = undefined; } finally { clearTimeout(timer); }
          }
          if (!response?.ok) message.mediaDownloadFailed = true;
          else {
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length <= 20 * 1024 * 1024) {
              message.mediaBytesBase64 = bytes.toString('base64');
              message.mediaMimeType = message.video?.mime_type ?? message.document?.mime_type ?? 'image/jpeg';
              message.mediaFileSize = bytes.length;
            } else message.mediaDownloadFailed = true;
          }
        }
      }
    } catch { if (message) message.mediaDownloadFailed = true; }
    await fetch(ingestUrl, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': webhookSecret },
      body: JSON.stringify(update),
    }).then(response => { if (!response.ok) throw Error('TELEGRAM_INGEST_FAILED'); }).catch(() => { throw Error('TELEGRAM_INGEST_FAILED'); });
  };

  bot.on('channel_post', ctx => forward(ctx.update));
  bot.on('edited_channel_post', ctx => forward(ctx.update));
  bot.on('message:chat_shared', async ctx => {
    if (!webhookSecret) return;
    await fetch(telegramInternalUrl('chat-shared', { baseUrl: process.env.GPOINT_INGEST_URL, production })!, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': webhookSecret },
      body: JSON.stringify({ from: ctx.from, chat_shared: ctx.msg.chat_shared }),
    }).catch(() => undefined);
  });
  const productionPayments = production && process.env.GPOINT_MONETIZATION_ENV === 'production' && Boolean(webhookSecret);
  if (starsTestMode || productionPayments) {
    if (productionPayments) bot.command('paysupport', ctx => ctx.reply('For payment assistance, please contact GPoint support.'));
    if (starsTestMode) {
    bot.command('paysupport', ctx => ctx.reply('GPoint Telegram Stars is in closed test mode. No real payment was taken. For test assistance, contact the person who provided your test access.'));
    bot.command('starstest', async ctx => {
      if (!ctx.from) return ctx.reply('A test invoice is unavailable for this account.');
      const invoiceUrl = await createTelegramStarsTestInvoice({
        chatType: ctx.chat.type, telegramUserId: ctx.from.id,
        url: telegramInternalUrl('stars/create-invoice', { baseUrl: process.env.GPOINT_INGEST_URL, production, testMode: starsTestMode })?.toString(),
        secret: webhookSecret,
      });
      if (!invoiceUrl) return ctx.reply('A test invoice is unavailable for this account.');
      return ctx.reply('Closed test purchase: 1 Telegram Star. No real payment is taken.', { reply_markup: new InlineKeyboard().url('Open test invoice', invoiceUrl) });
    });
    }
    const checkoutApi = starsCheckoutApi ?? bot.api;
    bot.on('pre_checkout_query', ctx => answerTelegramStarsPreCheckout({
      updateId: ctx.update.update_id,
      query: ctx.preCheckoutQuery,
      url: telegramInternalUrl('stars/pre-checkout', { baseUrl: process.env.GPOINT_INGEST_URL, production, testMode: starsTestMode })?.toString(),
      secret: webhookSecret,
      answer: (ok, errorMessage) => checkoutApi.answerPreCheckoutQuery(ctx.preCheckoutQuery.id, ok, errorMessage ? { error_message: errorMessage } : {}),
      timeoutMs: 4000,
    }));
    bot.on('message:successful_payment', async ctx => {
      const delivered = await forwardTelegramStarsPayment({
        updateId: ctx.update.update_id,
        message: ctx.message,
        url: telegramInternalUrl('stars/successful-payment', { baseUrl: process.env.GPOINT_INGEST_URL, production, testMode: starsTestMode })?.toString(),
        secret: webhookSecret,
      });
      // Do not confirm the polling offset until Core has durably accepted the proof.
      // A failed handler terminates polling without bot.stop(), which would confirm it.
      if (!delivered) {
        console.error('[GPoint] Telegram Stars proof delivery failed', { updateId: ctx.update.update_id });
        throw new Error('STARS_PROOF_DELIVERY_FAILED');
      }
    });
  }
  bot.on('my_chat_member', async ctx => {
    if (!webhookSecret) return;
    const update = ctx.update.my_chat_member;
    console.info('[GPoint] my_chat_member received', {
      updateId: ctx.update.update_id,
      chatType: update?.chat?.type ?? null,
      newStatus: update?.new_chat_member?.status ?? null,
      actorPresent: Boolean(update?.from?.id),
    });
    const response = await fetch(telegramInternalUrl('my-chat-member', { baseUrl: process.env.GPOINT_INGEST_URL, production })!, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': webhookSecret },
      body: JSON.stringify({ ...update, updateId: ctx.update.update_id }),
    }).catch(() => undefined);
    console.info('[GPoint] my_chat_member forwarded', { updateId: ctx.update.update_id, apiStatus: response?.status ?? 'NETWORK_ERROR' });
  });
  if (starsTestMode || productionPayments) {
    let reconcilingStars = false;
    let starsRecoveryOffset = 0;
    const reconcileStars = async () => {
      if (reconcilingStars || !webhookSecret) return;
      reconcilingStars = true;
      try {
        const result = await reconcileTelegramStarsTransactions({
          offset: starsRecoveryOffset,
          getTransactions: options => (starsRecoveryApi ?? bot.api).getStarTransactions(options),
          submitTransaction: transaction => submitTelegramStarsTransaction({
            transaction,
            url: telegramInternalUrl('stars/transaction', { baseUrl: process.env.GPOINT_INGEST_URL, production, testMode: starsTestMode })?.toString(),
            secret: webhookSecret,
          }),
        });
        starsRecoveryOffset = result.nextOffset;
        if (result.unmatched) console.warn('[GPoint] Telegram Stars recovery found transactions without a matching test order', { unmatched: result.unmatched });
        if (result.failed) console.error('[GPoint] Telegram Stars recovery could not submit some confirmed transactions', { failed: result.failed, unmatched: result.unmatched, retryOffset: result.nextOffset });
        if (!result.complete && !result.failed) console.error('[GPoint] Telegram Stars recovery scan will continue from its bounded page cursor', { pages: 100, nextOffset: result.nextOffset });
      } catch {
        console.error('[GPoint] Telegram Stars transaction recovery is temporarily unavailable', { retryOffset: starsRecoveryOffset });
      } finally { reconcilingStars = false; }
    };
    void reconcileStars();
    const recoveryTimer = setInterval(() => { void reconcileStars(); }, 60_000);
    recoveryTimer.unref();
  }
  bot.catch(error => {
    // grammY's default handler calls stop(), which confirms the last attempted update.
    // Reject the polling loop instead; Telegram can redeliver the unconfirmed update.
    if (error.error instanceof Error && ['STARS_PROOF_DELIVERY_FAILED', 'TELEGRAM_INGEST_FAILED'].includes(error.error.message)) throw error;
    console.error('[GPoint] Telegram update handler failed', { updateId: error.ctx.update.update_id });
  });
  bot.start({
    allowed_updates: allowedTelegramUpdates(),
    onStart: () => { pollingStarted = true; },
  }).catch(() => {
    pollingStarted = false;
    console.error('[GPoint] Telegram polling stopped; restart required');
    process.exitCode = 1;
    readinessServer.close();
  });
}
