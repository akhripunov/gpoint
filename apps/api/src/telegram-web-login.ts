import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export function verifyTelegramWebLogin(input: unknown, botToken: string, now = Math.floor(Date.now() / 1000)): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !botToken) throw new Error('Invalid login');
  const data = input as Record<string, unknown>;
  const allowed = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date'];
  if (Object.keys(data).some(k => ![...allowed, 'hash'].includes(k))) throw new Error('Invalid fields');
  const hash = data.hash;
  const date = Number(data.auth_date);
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash) || !Number.isSafeInteger(date) || date > now + 30 || now - date > 300 ||
      !/^\d+$/.test(String(data.id)) || !Number.isSafeInteger(Number(data.id)) || Number(data.id) <= 0 ||
      typeof data.first_name !== 'string' || Object.values(data).some(v => !['string', 'number'].includes(typeof v))) throw new Error('Invalid login');
  const fields = Object.fromEntries(allowed.filter(k => data[k] !== undefined).map(k => [k, String(data[k])]));
  const check = Object.keys(fields).sort().map(k => `${k}=${fields[k]}`).join('\n');
  const key = createHash('sha256').update(botToken).digest();
  const expected = createHmac('sha256', key).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw new Error('Invalid signature');
  return fields;
}
