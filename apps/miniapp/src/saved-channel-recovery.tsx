import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, pendingTelegramChannelConnection, resumeSavedTelegramChannelConnection, telegramChannelConnectionStatus } from './api/client';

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
