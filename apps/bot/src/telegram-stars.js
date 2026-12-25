const PAYMENT_API_TIMEOUT_MS = 7000;
const PRE_CHECKOUT_API_TIMEOUT_MS = 4000;
const MAX_RECOVERY_PAGES = 100;
const RECOVERY_PAGE_SIZE = 100;

export function allowedTelegramUpdates(current = ['message', 'channel_post', 'edited_channel_post', 'my_chat_member', 'callback_query']) {
  return current.includes('pre_checkout_query') ? current : [...current, 'pre_checkout_query'];
}

export function telegramStarsPaymentPayload(updateId, message) {
  const payment = message?.successful_payment;
  if (!message?.from?.id || !payment) return null;
  return {
    updateId,
    telegramUserId: String(message.from.id),
    payment: {
      invoicePayload: payment.invoice_payload,
      currency: payment.currency,
      totalAmount: payment.total_amount,
      telegramPaymentChargeId: payment.telegram_payment_charge_id,
      ...(payment.subscription_expiration_date !== undefined ? { subscriptionExpirationDate: payment.subscription_expiration_date } : {}),
      ...(payment.is_recurring ? { isRecurring: true } : {}),
      ...(payment.is_first_recurring ? { isFirstRecurring: true } : {}),
    },
  };
}

async function postProtectedJson({ url, secret, body, fetchImpl, timeoutMs, retries = 1, retryDelayMs = 0 }) {
  if (!secret || !url) return null;
  for (let attempt = 0; attempt < retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': secret },
        body: JSON.stringify(body),
      });
      if (response.ok) return await response.json();
    } catch { /* Retry the same immutable proof; API writes are idempotent. */ }
    finally { clearTimeout(timer); }
    if (attempt + 1 < retries && retryDelayMs > 0) await new Promise(resolve => setTimeout(resolve, retryDelayMs));
  }
  return null;
}

export async function forwardTelegramStarsPayment({ updateId, message, url, secret, fetchImpl = fetch, timeoutMs = PAYMENT_API_TIMEOUT_MS, retries = 3, retryDelayMs = 250 }) {
  const payload = telegramStarsPaymentPayload(updateId, message);
  if (!payload) return false;
  return (await postProtectedJson({ url, secret, body: payload, fetchImpl, timeoutMs, retries, retryDelayMs })) !== null;
}

function isInvoiceTransaction(transaction) {
  const partner = transaction?.source ?? transaction?.receiver;
  return partner?.type === 'user' && partner.transaction_type === 'invoice_payment';
}

export async function submitTelegramStarsTransaction({ transaction, url, secret, fetchImpl = fetch, timeoutMs = PAYMENT_API_TIMEOUT_MS, retries = 3, retryDelayMs = 250 }) {
  if (!isInvoiceTransaction(transaction)) return false;
  const result = await postProtectedJson({ url, secret, body: { transaction }, fetchImpl, timeoutMs, retries, retryDelayMs });
  if (result?.matched === true) return true;
  if (result?.matched === false) return 'unmatched';
  return false;
}

export async function reconcileTelegramStarsTransactions({ getTransactions, submitTransaction, offset = 0, limit = RECOVERY_PAGE_SIZE, maxPages = MAX_RECOVERY_PAGES }) {
  let scanned = 0;
  let submitted = 0;
  let unmatched = 0;
  let failed = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const pageOffset = offset;
    const response = await getTransactions({ limit, offset: pageOffset });
    const transactions = Array.isArray(response?.transactions) ? response.transactions : [];
    scanned += transactions.length;
    let pageFailed = 0;
    for (const transaction of transactions) {
      if (isInvoiceTransaction(transaction)) {
        const result = await submitTransaction(transaction);
        if (result === true) submitted += 1;
        else if (result === 'unmatched') unmatched += 1;
        else { failed += 1; pageFailed += 1; }
      }
    }
    if (pageFailed) return { scanned, submitted, unmatched, failed, complete: false, nextOffset: pageOffset };
    if (transactions.length < limit) return { scanned, submitted, unmatched, failed, complete: true, nextOffset: 0 };
    offset += transactions.length;
  }
  return { scanned, submitted, unmatched, failed, complete: false, nextOffset: offset };
}

export async function createTelegramStarsTestInvoice({ chatType, telegramUserId, url, secret, fetchImpl = fetch, timeoutMs = PAYMENT_API_TIMEOUT_MS }) {
  if (chatType !== 'private' || !Number.isSafeInteger(telegramUserId) || telegramUserId <= 0 || !secret || !url) return null;
  const response = await postProtectedJson({ url, secret, body: { telegramUserId: String(telegramUserId) }, fetchImpl, timeoutMs });
  if (typeof response?.invoiceUrl !== 'string') return null;
  try {
    const parsed = new URL(response.invoiceUrl);
    return parsed.protocol === 'https:' && ['t.me', 'telegram.me'].includes(parsed.hostname) ? parsed.href : null;
  } catch { return null; }
}

export async function answerTelegramStarsPreCheckout({ updateId, query, url, secret, fetchImpl = fetch, answer, timeoutMs = PRE_CHECKOUT_API_TIMEOUT_MS }) {
  let timer;
  let approved = false;
  try {
    const payload = { updateId, query: { id: query.id, telegramUserId: String(query.from.id), currency: query.currency,
      totalAmount: query.total_amount, invoicePayload: query.invoice_payload } };
    if (!secret || !url) throw new Error('unavailable');
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': secret },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error('unavailable');
    approved = (await response.json())?.ok === true;
  } catch { approved = false; }
  finally { clearTimeout(timer); }
  try {
    await answer(approved, approved ? undefined : 'Payment validation failed or is temporarily unavailable.');
    return approved;
  } catch { return false; }
}
export function paymentSupportReply(url = '') {
  const valid = /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}$/.test(url) ||
    /^mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(url);
  return valid ? 'For payment support and refund requests, contact ' + url +
    '. Include the transaction reference if available. Never send passwords or bot tokens.' :
    'Payment support is temporarily unavailable.';
}
export function registerPaymentSupport(bot, enabled, getUrl) {
  if (enabled) bot.command('paysupport', ctx => ctx.reply(paymentSupportReply(getUrl())));
}
