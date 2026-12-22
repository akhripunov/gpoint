export function badgeText(count: number): string | null;
export function initialPollDelay(random?: () => number): number;
export function unreadPollDelay(failures: number): number;
export function chatMessagePresentation(role: 'user' | 'assistant' | 'system'): { side: 'mine' | 'theirs' | 'system' };
