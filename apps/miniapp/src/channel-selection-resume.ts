import { createContext } from 'react';

export const ChannelSelectionOwner = createContext('');

// A short-lived navigation hint. The server verifies the challenge and account.
const key = 'gpoint.channel-selection';
type SelectionHint = { challengeId: string; expiresAt: string; ownerId: string };
export function readChannelSelectionHint(ownerId: string): SelectionHint | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as SelectionHint | null;
    if (ownerId && value?.ownerId === ownerId && typeof value.challengeId === 'string' && Date.parse(value.expiresAt) > Date.now()) return value;
    localStorage.removeItem(key);
  } catch { /* Storage may be unavailable in the Telegram WebView. */ }
  return null;
}
export function saveChannelSelectionHint(value: SelectionHint) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Server recovery remains available. */ }
}
export function clearChannelSelectionHint() {
  try { localStorage.removeItem(key); } catch { /* Storage may be unavailable. */ }
}
