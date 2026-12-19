import { randomUUID } from 'node:crypto';
export type SessionRecord = { userId: string; expiresAt: number; web?: boolean; telegramTestVerified?: boolean; telegramProductionIdentity?: string };
const sessions = new Map<string, SessionRecord>();
export function createSession(userId: string, now = Date.now()): string { const token=randomUUID(); sessions.set(token,{userId,expiresAt:now+3600_000}); return token; }
export function createVerifiedTelegramTestSession(userId: string): string {
  const token = randomUUID();
  sessions.set(token, { userId, expiresAt: Date.now() + 3600_000, telegramTestVerified: true });
  return token;
}
export function resolveVerifiedTelegramTestSession(token: string | undefined): string | null {
  const userId = resolveSession(token);
  return userId && token && sessions.get(token)?.telegramTestVerified ? userId : null;
}
export function resolveSession(token: string|undefined, now = Date.now()): string|null { if(!token)return null; const s=sessions.get(token); if(!s||s.expiresAt<=now){sessions.delete(token);return null;} return s.userId; }

export function createVerifiedTelegramProductionSession(userId: string, identity: string): string {
  const token = randomUUID();
  sessions.set(token, { userId, expiresAt: Date.now() + 3600_000, telegramProductionIdentity: identity });
  return token;
}
export function resolveVerifiedTelegramProductionSession(token: string | undefined, identity: string): string | null {
  const userId = resolveSession(token);
  return userId && token && sessions.get(token)?.telegramProductionIdentity === identity ? userId : null;
}

export function createWebSession(userId: string): string {
  const token=randomUUID();
  sessions.set(token,{userId,expiresAt:Date.now()+3600_000,web:true});
  return token;
}
export function isWebSession(token: string | undefined) {
  return !!token && !!resolveSession(token) && sessions.get(token)?.web === true;
}
