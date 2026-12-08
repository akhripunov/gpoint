const PAYMENT_API_TIMEOUT_MS = 7000;
export function allowedTelegramUpdates(current = ['message', 'channel_post', 'edited_channel_post', 'my_chat_member']) {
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
    },
  };
}
export async function forwardTelegramStarsPayment({ updateId, message, url, secret, fetchImpl = fetch }) {
  const payload = telegramStarsPaymentPayload(updateId, message);
  if (!payload || !secret || !url) return false;
  try {
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-telegram-webhook-secret': secret },
      body: JSON.stringify(payload),
    });
    return response.ok;
  } catch { return false; }
}
export async function answerTelegramStarsPreCheckout({ updateId, query, url, secret, fetchImpl = fetch, answer, timeoutMs = PAYMENT_API_TIMEOUT_MS }) {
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
