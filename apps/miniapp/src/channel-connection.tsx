import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { creatorAgreement, openTelegramStartChannel, pendingTelegramChannelConnection, startTelegramChannelConnection, telegramChannelConnectionStatus } from './api/client';
import { tr } from './i18n';
import { Button } from './ui/components';

export function ChannelConnection({ onConnected, previousChannelTitle }: { onConnected: () => void; previousChannelTitle?: string }) {
  const client = useQueryClient();
  const agreement = useQuery({ queryKey: ['creator-agreement'], queryFn: creatorAgreement, retry: false });
  const [challengeId, setChallengeId] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [selectionExpired, setSelectionExpired] = useState(false);
  const [recoverable, setRecoverable] = useState('');
  const [waiting, setWaiting] = useState(false);
  const restored = useRef(false);
  const pending = useQuery({ queryKey: ['creator-channel-pending'], queryFn: pendingTelegramChannelConnection, retry: 1 });
  const status = useQuery({ queryKey: ['creator-channel-start-status', challengeId],
    queryFn: () => telegramChannelConnectionStatus(challengeId), enabled: !!challengeId,
    refetchInterval: 1500, retry: false });
  useEffect(() => {
    if (restored.current || opening || !pending.isFetchedAfterMount || !pending.isSuccess || !pending.data) return;
    restored.current = true;
    if (!pending.data.challengeId) return;
    if (pending.data.status === 'VERIFYING' || pending.data.status === 'WAITING_FOR_CHANNEL') {
      client.removeQueries({ queryKey: ['creator-channel-start-status', pending.data.challengeId], exact: true });
      setChallengeId(pending.data.challengeId);
    }
    if (pending.data.status === 'RECOVERABLE') setRecoverable(pending.data.challengeId);
  }, [pending.data, pending.isFetchedAfterMount, pending.isSuccess, opening, client]);
  useEffect(() => {
    if (!challengeId) return;
    const resume = () => { if (document.visibilityState === 'visible') void status.refetch(); };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume); };
  }, [challengeId, status.refetch]);
  useEffect(() => {
    if (!challengeId) return;
    if (status.data?.status === 'CONNECTED') {
      setChallengeId('');
      void client.invalidateQueries({ queryKey: ['creator-me'] });
      void client.invalidateQueries({ queryKey: ['telegram-channel'] });
      onConnected();
    } else if (status.data?.status === 'RECOVERABLE') {
      setRecoverable(challengeId); setChallengeId(''); setWaiting(false);
    } else if (status.data?.status === 'FAILED') {
      setAccessDenied(status.data.reason === 'ACCESS_DENIED' || status.data.reason === 'CHANNEL_UNAVAILABLE');
      setSelectionExpired(status.data.reason === 'SELECTION_EXPIRED');
      setError(true);
      setChallengeId(''); setWaiting(false);
    } else if (status.data?.status === 'WAITING_FOR_CHANNEL') setWaiting(true);
    else if (status.data?.status === 'VERIFYING') setWaiting(false);
  }, [challengeId, status.data?.status, client, onConnected]);
  const connect = async (recoverPrevious = false, resumeAttemptId?: string) => {
    if (opening || agreement.isLoading) return;
    restored.current = true;
    setOpening(true); setError(false); setAccessDenied(false); setSelectionExpired(false); setChallengeId(''); setRecoverable(''); setWaiting(false);
    try {
      const result = await startTelegramChannelConnection(agreement.data?.agreement?.version, recoverPrevious, resumeAttemptId);
      if (result.status === 'CONNECTED') { await client.invalidateQueries({ queryKey: ['creator-me'] }); await client.invalidateQueries({ queryKey: ['telegram-channel'] }); onConnected(); return; }
      client.removeQueries({ queryKey: ['creator-channel-start-status', result.challengeId], exact: true });
      setChallengeId(result.challengeId);
      if (!recoverPrevious && !resumeAttemptId && result.status !== 'VERIFYING') openTelegramStartChannel();
    } catch { setChallengeId(''); setError(true); }
    finally { setOpening(false); }
  };
  return <section className="account channel-connection" aria-label={tr('Connect Telegram channel')}>
    <h1>{tr('Connect your Telegram channel')}</h1>
    <p className="profile-bio">{tr('Choose your channel and grant the GPoint bot administrator rights to automatically import posts.')}</p>
    <p className="profile-bio">{tr('By connecting a channel, you confirm you have rights to its content.')} {tr("GPoint automatically imports and analyzes eligible posts with AI (DeepSeek).")}{agreement.data?.agreement && <> {tr('You also accept the')} <a href={agreement.data.agreement.url} target="_blank" rel="noopener noreferrer">{tr('Creator Agreement terms')}</a>.</>}</p>
    <Button onClick={() => void connect()} disabled={opening || agreement.isLoading || pending.isLoading}>{tr(challengeId || recoverable ? 'Connect another channel' : 'Connect channel')}</Button>
    {recoverable && <><p role="status">{tr('Your channel selection was saved. Resume to verify access.')}</p><Button variant="secondary" onClick={() => void connect(false, recoverable)} disabled={opening || agreement.isLoading}>{tr('Resume connection')}</Button></>}
    {previousChannelTitle && <Button variant="secondary" onClick={() => void connect(true)} disabled={opening || agreement.isLoading}>{tr('Verify previous channel')}: {previousChannelTitle}</Button>}
    {challengeId && <p role="status">{tr(waiting ? 'Return to GPoint after adding the bot to your channel.' : 'Verifying connection…')}</p>}
    {challengeId && status.data?.reason === 'BOT_RIGHTS' && <p role="status">{tr('Grant GPoint permission to post in the channel.')}</p>}
    {challengeId && status.data?.reason === 'TELEGRAM_UNAVAILABLE' && <p role="status">{tr("Couldn't verify the connection yet.")} <Button variant="secondary" onClick={() => void status.refetch()}>{tr('Retry')}</Button></p>}
    {status.isError && challengeId && <p role="alert">{tr("Couldn't verify the connection yet.")} <Button variant="secondary" onClick={() => void status.refetch()}>{tr('Retry')}</Button></p>}
    {pending.isError && !challengeId && <p role="alert">{tr("Couldn't verify the connection yet.")} <Button variant="secondary" onClick={() => void pending.refetch()}>{tr('Retry')}</Button></p>}
    {error && <p role="alert">{tr(accessDenied ? 'Channel access could not be verified. Check your administrator rights.' : selectionExpired ? 'Channel selection expired. Connect again to continue.' : 'Could not open Telegram channel connection.')}</p>}
  </section>;
}
