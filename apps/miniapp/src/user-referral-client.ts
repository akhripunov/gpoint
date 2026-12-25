import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { userAccess, userReferralHistory, userReferralSummary } from './api/client';

export function useUserAccess(enabled: boolean) {
  const client = useQueryClient();
  const [, tick] = useState(0);
  const access = useQuery({ queryKey: ['user-access'], queryFn: userAccess, enabled, retry: false });
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => { if (document.visibilityState !== 'hidden') void client.invalidateQueries({ queryKey: ['user-access'] }); };
    const interval = window.setInterval(() => { tick(n => n + 1); }, 1000);
    const poll = window.setInterval(refresh, 30000);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(interval); window.clearInterval(poll); window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [client, enabled]);
  useEffect(() => {
    const data = access.data;
    if (!data?.expiresAt) return;
    const delay = Date.parse(data.expiresAt) - Date.parse(data.serverNow);
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = window.setTimeout(() => { void client.invalidateQueries({ queryKey: ['user-access'] }); }, Math.min(delay + 100, 2147483647));
    return () => window.clearTimeout(timer);
  }, [client, access.data]);
  useEffect(() => {
    const data = access.data;
    if (!data?.points) return;
    const delay = Date.parse(data.points.resetsAt) - Date.parse(data.serverNow);
    if (!Number.isFinite(delay) || delay <= 0) return;
    const timer = window.setTimeout(() => { void client.invalidateQueries({ queryKey: ['user-access'] }); }, Math.min(delay + 100, 2147483647));
    return () => window.clearTimeout(timer);
  }, [client, access.data]);
  return { ...access, elapsedMs: access.dataUpdatedAt ? Math.max(0, Date.now() - access.dataUpdatedAt) : 0 };
}
export function useUserReferrals(enabled: boolean) {
  const summary = useQuery({ queryKey: ['user-referrals'], queryFn: userReferralSummary, enabled, retry: false });
  const history = useInfiniteQuery({ queryKey: ['user-referral-history'], queryFn: ({ pageParam }) => userReferralHistory(pageParam), initialPageParam: undefined as string | undefined, getNextPageParam: page => page.nextCursor ?? undefined, enabled, retry: false });
  return { summary, history };
}
export function durationLabel(seconds: number) {
  const hours = Math.ceil(Math.max(0, seconds) / 3600);
  return hours >= 24 ? Math.floor(hours / 24) + ' days' + (hours % 24 ? ' ' + hours % 24 + ' hours' : '') : hours + ' hours';
}
export async function shareReferral(link: string) {
  const telegram = (window as any).Telegram?.WebApp;
  if (telegram?.openTelegramLink) {
    telegram.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(link));
  } else if (navigator.share) {
    await navigator.share({ url: link });
  } else {
    throw new Error('Sharing is unavailable in this browser.');
  }
}
