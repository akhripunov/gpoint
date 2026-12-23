import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { acknowledgeCreatorChannelSelection, ApiError, creatorChannelSelectionStatus, pendingCreatorChannelSelection, pendingTelegramChannelConnection, resumeSavedTelegramChannelConnection, telegramChannelConnectionStatus } from './api/client';

/** Restore an explicitly authorized installation even when the app reopened on Feed. */
export function SavedChannelRecovery({ onConnected, onAttention }: { onConnected: () => void; onAttention: () => void }) {
  const pending = useQuery({ queryKey: ['creator-channel-pending'], queryFn: pendingTelegramChannelConnection, retry: 1 });
  const attempted = useRef('');
  const [challengeId, setChallengeId] = useState('');
  const connected = useRef(false);
  const attentionShown = useRef(false);
  const { mutateAsync: resume } = useMutation({ mutationFn: resumeSavedTelegramChannelConnection,
    retry: (count, error) => count < 2 && (!(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.status === 429) });
  useEffect(() => {
    const saved = pending.data;
    if (!saved?.canAutoResume || !saved.challengeId || attempted.current === saved.challengeId) return;
    if (saved.status !== 'RECOVERABLE' && saved.status !== 'VERIFYING') return;
    attempted.current = saved.challengeId;
    if (saved.status === 'VERIFYING') { setChallengeId(saved.challengeId); return; }
    void resume(saved.challengeId).then(result => {
      if (result.status === 'CONNECTED') { if (!connected.current) { connected.current = true; onConnected(); } }
      else if (result.status === 'VERIFYING' && result.challengeId) setChallengeId(result.challengeId);
      else if (!attentionShown.current) { attentionShown.current = true; onAttention(); }
    }).catch(() => { if (!attentionShown.current) { attentionShown.current = true; onAttention(); } });
  }, [pending.data, onConnected, onAttention, resume]);
  const status = useQuery({ queryKey: ['creator-channel-start-status', challengeId],
    queryFn: () => telegramChannelConnectionStatus(challengeId), enabled: !!challengeId, retry: 2,
    refetchInterval: query => ['CONNECTED', 'FAILED', 'RECOVERABLE'].includes(query.state.data?.status) ? false : 1500 });
  useEffect(() => {
    if (status.data?.status === 'CONNECTED' && !connected.current) { connected.current = true; onConnected(); }
    else if (!attentionShown.current && (status.isError || status.data?.status === 'FAILED' || status.data?.status === 'RECOVERABLE' || status.data?.reason === 'BOT_RIGHTS' || status.data?.reason === 'TELEGRAM_UNAVAILABLE')) {
      attentionShown.current = true; onAttention();
    }
  }, [status.data, status.isError, onConnected, onAttention]);
  return null;
}


/** Restore a selected channel even if Telegram closed the WebView before confirmation. */
export function NativeChannelRecovery({ onConnected }: { onConnected: () => void }) {
  const client = useQueryClient();
  const startedAt = useRef(Date.now());
  const pending = useQuery({ queryKey: ['creator-channel-selection-pending'], queryFn: pendingCreatorChannelSelection, retry: 1,
    // Telegram may deliver chat_shared just after the WebView reopens.
    refetchInterval: query => !query.state.data?.challengeId && Date.now() - startedAt.current < 60_000 ? 5000 : false });
  const challengeId = pending.data?.challengeId ?? '';
  const status = useQuery({ queryKey: ['creator-channel-selection-status', challengeId],
    queryFn: () => creatorChannelSelectionStatus(challengeId), enabled: !!challengeId, retry: 2,
    refetchInterval: query => ['CONNECTED', 'FAILED'].includes(query.state.data?.status) ? false : 1500 });
  const completed = useRef('');
  useEffect(() => {
    if (!pending.isFetchedAfterMount || !challengeId || status.data?.status !== 'CONNECTED' || completed.current === challengeId) return;
    completed.current = challengeId;
    onConnected();
    void acknowledgeCreatorChannelSelection(challengeId).then(() => client.invalidateQueries({ queryKey: ['creator-channel-selection-pending'] })).catch(() => undefined);
  }, [challengeId, pending.isFetchedAfterMount, status.data?.status, onConnected, client]);
  return null;
}
