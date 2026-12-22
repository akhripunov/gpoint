import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isWebSession, resolveSession } from './session.js';

// Imported posts require at least one ready photo or video in every destination.
const readyTelegramMedia = { some: { media: { kind: { in: ['IMAGE', 'VIDEO'] }, status: 'READY' } } };
export const telegramMediaPost = {
  OR: [
    { source: { not: 'TELEGRAM_CHANNEL' } },
    { source: 'TELEGRAM_CHANNEL', media: readyTelegramMedia },
  ],
};

// The destination is stored on the post so a channel reconnect cannot expose
// publications from a previously connected channel.
export const webVisiblePost = {
  OR: [
    { source: { not: 'TELEGRAM_CHANNEL' } },
    { source: 'TELEGRAM_CHANNEL', telegramPublicationMode: 'MINI_APP_AND_WEB', media: readyTelegramMedia },
  ],
};

export function viewerPostVisibility(authorization?: string) {
  const token = authorization?.replace(/^Bearer\s+/i, '');
  return resolveSession(token) && !isWebSession(token) ? telegramMediaPost : webVisiblePost;
}

// Media elements cannot send bearer headers. Short-lived, asset-bound
// capabilities are issued only in authenticated Mini App responses. They do
// not contain a session token and are invalidated on process restart.
const mediaKey = randomBytes(32);
const lifetimeSeconds = 3600;
const sign = (id: string, expires: number) => createHmac('sha256', mediaKey)
  .update('gpoint-miniapp-media-v1\0' + id + '\0' + expires).digest('base64url');

export function miniAppMediaUrl(id: string, source: string | undefined, authenticated: boolean) {
  const path = '/media/assets/' + encodeURIComponent(id);
  if (!authenticated || source !== 'TELEGRAM_CHANNEL') return path;
  const expires = Math.floor(Date.now() / 1000) + lifetimeSeconds;
  return path + '?mini=' + expires + '.' + sign(id, expires);
}

export function validMiniAppMediaToken(id: string, token: unknown, now = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || !/^\d{10}\.[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const [stamp, signature] = token.split('.');
  const expires = Number(stamp);
  if (expires <= now || expires > now + lifetimeSeconds) return false;
  const expected = Buffer.from(sign(id, expires));
  const supplied = Buffer.from(signature);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
