import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, markCreatorMessagesRead, markCreatorMessagesReadThrough, messagesUnread } from './api/client';
import { initialPollDelay, unreadPollDelay } from './messages-unread-policy.js';
import { useThreadViewport } from '@assistant-ui/react';

type UnreadContextValue = { userId: string; visible: boolean; hasSummary: boolean; total: number; counts: Map<string, number>; acknowledgeIds(creatorId: string, ids: string[], signal: AbortSignal): Promise<void>; acknowledge(creatorId: string, throughMessageId: string, signal: AbortSignal, cursor?: string): Promise<{ throughMessageId: string; complete: boolean; nextCursor: string | null }> };
const UnreadContext = createContext<UnreadContextValue | null>(null);
export function useMessagesUnread() {
  const state = useContext(UnreadContext);
  if (!state) throw new Error('MessagesUnreadProvider required');
  return state;
}

export function MessagesUnreadProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const queryClient = useQueryClient();
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [ready, setReady] = useState(false);
  const failures = useRef(0);
  const priorSignature = useRef<string | null>(null);
  const key = useMemo(() => ['messages-unread', userId], [userId]);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    const timer = setTimeout(() => setReady(true), initialPollDelay());
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  const summary = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      try { const result = await messagesUnread(signal); failures.current = 0; return result; }
      catch (error) { if (!signal.aborted) failures.current++; throw error; }
    },
    enabled: Boolean(userId && ready && visible), retry: false,
    refetchInterval: () => visible ? unreadPollDelay(failures.current) : false,
    refetchIntervalInBackground: false, refetchOnWindowFocus: true, refetchOnReconnect: true,
  });
  useEffect(() => {
    if (!summary.data) return;
    const signature = JSON.stringify(summary.data.items);
    if (priorSignature.current !== signature) void queryClient.invalidateQueries({ queryKey: ['messages-inbox'] });
    priorSignature.current = signature;
  }, [summary.data, queryClient]);
  useEffect(() => () => {
    for (const queryKey of [key, ['messages-state'], ['messages-inbox'], ['creator-messages']]) {
      void queryClient.cancelQueries({ queryKey }); queryClient.removeQueries({ queryKey });
    }
  }, [queryClient, key]);
  const acknowledge = useCallback(async (creatorId: string, throughMessageId: string, signal: AbortSignal, cursor?: string) => {
    await queryClient.cancelQueries({ queryKey: key });
    const result = await markCreatorMessagesReadThrough(creatorId, throughMessageId, signal, cursor);
    if (result.throughMessageId !== throughMessageId) throw new Error('read acknowledgement mismatch');
    if (result.complete) {
      // Discard snapshots started before or during the write.
      await queryClient.cancelQueries({ queryKey: key });
      await queryClient.cancelQueries({ queryKey: ['messages-inbox'] });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        queryClient.invalidateQueries({ queryKey: ['messages-inbox'] }),
        queryClient.invalidateQueries({ queryKey: ['creator-messages', creatorId] }),
      ]);
    }
    return result;
  }, [queryClient, key]);
  const acknowledgeIds = useCallback(async (creatorId: string, ids: string[], signal: AbortSignal) => {
    await queryClient.cancelQueries({ queryKey: key });
    const result = await markCreatorMessagesRead(creatorId, ids, signal);
    if (result.acknowledgedMessageIds.length !== ids.length || ids.some(id => !result.acknowledgedMessageIds.includes(id))) throw new Error('read acknowledgement mismatch');
    if (signal.aborted) return;
    await queryClient.cancelQueries({ queryKey: key });
    await queryClient.cancelQueries({ queryKey: ['messages-inbox'] });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      queryClient.invalidateQueries({ queryKey: ['messages-inbox'] }),
    ]);
  }, [queryClient, key]);
  const counts = useMemo(() => new Map(summary.data?.items.map(item => [item.creatorId, item.unreadCount]) ?? []), [summary.data]);
  const value = useMemo(() => ({ userId, visible, hasSummary: Boolean(summary.data), total: summary.data?.totalUnread ?? 0, counts, acknowledge, acknowledgeIds }), [userId, visible, summary.data, counts, acknowledge, acknowledgeIds]);
  return <UnreadContext.Provider value={value}>{children}</UnreadContext.Provider>;
}
