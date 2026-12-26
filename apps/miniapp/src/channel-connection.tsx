import { useContext, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  acknowledgeCreatorChannelSelection, cancelCreatorChannelSelection, creatorAgreement, creatorChannelSelectionStatus, pendingCreatorChannelSelection,
  prepareCreatorChannelSelection, requestCreatorTelegramChannel, pendingTelegramChannelConnection,
  startTelegramChannelConnection, telegramChannelConnectionStatus,
} from './api/client';
import { tr } from './i18n';
import { Button } from './ui/components';
import { ChannelSelectionOwner, clearChannelSelectionHint, readChannelSelectionHint, saveChannelSelectionHint } from './channel-selection-resume';

export function ChannelConnection({ onConnected, previousChannelTitle }: { onConnected: () => void; previousChannelTitle?: string }) {
  const client = useQueryClient();
  const ownerId = useContext(ChannelSelectionOwner);
  const agreement = useQuery({ queryKey: ['creator-agreement'], queryFn: creatorAgreement, retry: false });
  const [challengeId, setChallengeId] = useState(() => readChannelSelectionHint(ownerId)?.challengeId ?? '');
  const [recovery, setRecovery] = useState(false);
  const [opening, setOpening] = useState(false);
  const [ignorePending, setIgnorePending] = useState(false);
  const [recoverable, setRecoverable] = useState('');
  const [error, setError] = useState<'connection' | 'telegram' | 'busy' | null>(null);
  const [selectionStopped, setSelectionStopped] = useState(false);
  const [selectionSent, setSelectionSent] = useState(false);
  const selectionAbort = useRef<AbortController | null>(null);
  const cancelling = useRef(false);
  const openingRef = useRef(false);
  const completed = useRef(false);
  const callbackRef = useRef(onConnected);
  callbackRef.current = onConnected;
  useEffect(() => () => selectionAbort.current?.abort(), []);
  const pending = useQuery({ queryKey: ['creator-channel-selection-pending'], queryFn: pendingCreatorChannelSelection,
    enabled: !challengeId && !opening && !ignorePending, refetchInterval: 3000, retry: false });
  const legacyPending = useQuery({ queryKey: ['creator-channel-pending'], queryFn: pendingTelegramChannelConnection, retry: 1 });
  useEffect(() => {
    if (challengeId || opening || ignorePending || !legacyPending.isFetchedAfterMount || !legacyPending.data?.challengeId) return;
    const saved = legacyPending.data;
    if (saved.status === 'RECOVERABLE') setRecoverable(saved.challengeId!);
    else if (saved.status === 'VERIFYING') { setRecovery(true); setChallengeId(saved.challengeId!); }
  }, [challengeId, opening, ignorePending, legacyPending.data, legacyPending.isFetchedAfterMount]);
  useEffect(() => {
    if (!challengeId && !opening && !ignorePending && pending.data?.challengeId) {
      setRecovery(false);
      setChallengeId(pending.data.challengeId);
    }
  }, [challengeId, opening, ignorePending, pending.data?.challengeId]);
  const status = useQuery({ queryKey: ['creator-channel-status', recovery, challengeId],
    queryFn: () => recovery ? telegramChannelConnectionStatus(challengeId) : creatorChannelSelectionStatus(challengeId),
    enabled: !!challengeId, refetchInterval: 1500, retry: false });
  useEffect(() => {
    if (!challengeId) return;
    if (status.data?.status === 'CONNECTED' && !completed.current) {
      completed.current = true;
      clearChannelSelectionHint();
      if (!recovery) void acknowledgeCreatorChannelSelection(challengeId).catch(() => undefined);
      void Promise.all([
        client.invalidateQueries({ queryKey: ['creator-me'] }),
        client.invalidateQueries({ queryKey: ['creator-personas'] }),
        client.invalidateQueries({ queryKey: ['creator-persona-genome'] }),
        client.invalidateQueries({ queryKey: ['telegram-channel'] }),
        client.invalidateQueries({ queryKey: ['creator-channel-selection-pending'] }),
      ]).then(() => callbackRef.current());
    } else if (status.data?.status === 'RECOVERABLE') {
      setRecoverable(challengeId); setIgnorePending(true); setChallengeId('');
    } else if (status.data?.status === 'FAILED' && !cancelling.current) {
      clearChannelSelectionHint();
      setIgnorePending(true); setChallengeId(''); setError('connection');
    }
  }, [challengeId, recovery, status.data?.status, client]);

  useEffect(() => {
    if (!challengeId) return;
    const resume = () => { if (document.visibilityState === 'visible') void status.refetch(); };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume); };
  }, [challengeId, status.refetch]);

  const stopSelection = async (id: string) => {
    if (cancelling.current) return;
    cancelling.current = true;
    selectionAbort.current?.abort();
    try {
      const result = await cancelCreatorChannelSelection(id);
      if (result.status === 'SELECTED') {
        setSelectionSent(true);
        void client.invalidateQueries({ queryKey: ['creator-channel-status'] });
        return;
      }
      clearChannelSelectionHint();
      setIgnorePending(true); setChallengeId(''); setError(null); setSelectionStopped(true);
    } catch { setError('connection'); }
    finally { cancelling.current = false; }
  };

  const connect = async (recoverPrevious = false, resumeAttemptId?: string) => {
    if (openingRef.current || agreement.isLoading || agreement.isError) return;
    openingRef.current = true;
    setOpening(true); setIgnorePending(true); setError(null); setSelectionStopped(false); setSelectionSent(false); setChallengeId(''); setRecovery(recoverPrevious || !!resumeAttemptId); setRecoverable('');
    try {
      if (recoverPrevious || resumeAttemptId) {
        const result = await startTelegramChannelConnection(agreement.data?.agreement?.version, recoverPrevious, resumeAttemptId);
        if (result.status === 'CONNECTED') {
          await Promise.all([client.invalidateQueries({ queryKey: ['creator-me'] }), client.invalidateQueries({ queryKey: ['telegram-channel'] }), client.invalidateQueries({ queryKey: ['creator-personas'] }), client.invalidateQueries({ queryKey: ['creator-persona-genome'] })]);
          callbackRef.current();
        } else setChallengeId(result.challengeId);
        return;
      }
      const controller = new AbortController();
      selectionAbort.current = controller;
      const prepared = await prepareCreatorChannelSelection(agreement.data?.agreement?.version);
      if (controller.signal.aborted) return;
      saveChannelSelectionHint({ ...prepared, ownerId });
      setChallengeId(prepared.challengeId);
      const result = await requestCreatorTelegramChannel(prepared.requestId, controller.signal);
      if (controller.signal.aborted) return;
      if (result === 'cancelled' || result === 'timed-out') {
        await stopSelection(prepared.challengeId);
        return;
      }
      if (result !== 'sent') {
        clearChannelSelectionHint();
        setChallengeId('');
        void cancelCreatorChannelSelection(prepared.challengeId).catch(() => undefined);
        setError(result === 'busy' ? 'busy' : 'telegram');
      } else setSelectionSent(true);
    } catch { clearChannelSelectionHint(); setChallengeId(''); setError('connection'); }
    finally { openingRef.current = false; setOpening(false); }
  };
  return <section className="account channel-connection" aria-label={tr('Connect Telegram channel')}>
    <h1>{tr('Connect your Telegram channel')}</h1>
    <p className="profile-bio">{tr('Choose your channel and grant the GPoint bot administrator rights to automatically import posts.')}</p>
    <p className="profile-bio">{tr('By connecting a channel, you confirm you have rights to its content.')} {tr("GPoint automatically imports and analyzes eligible posts with AI (DeepSeek).")}{agreement.data?.agreement && <> {tr('You also accept the')} <a href={agreement.data.agreement.url} target="_blank" rel="noopener noreferrer">{tr('Creator Agreement terms')}</a>.</>}</p>
    <Button onClick={() => void connect()} disabled={opening || !!challengeId || agreement.isLoading || agreement.isError}>{tr('Connect channel')}</Button>
    {recoverable && !challengeId && <><p role="status">{tr('Your channel selection was saved. Resume to verify access.')}</p><Button variant="secondary" onClick={() => void connect(false, recoverable)} disabled={opening || agreement.isLoading || agreement.isError}>{tr('Resume connection')}</Button></>}
    {previousChannelTitle && <Button variant="secondary" onClick={() => void connect(true)} disabled={opening || !!challengeId || agreement.isLoading || agreement.isError}>{tr('Verify previous channel')}: {previousChannelTitle}</Button>}
    {challengeId && <p role="status">{tr(status.data?.status === 'READY' && !recovery && !selectionSent ? 'Waiting for channel selection…' : 'Verifying connection…')}</p>}
    {challengeId && !recovery && !selectionSent && (status.data?.status === 'READY' || (!status.data && (opening || status.isError))) && <Button variant="secondary" onClick={() => void stopSelection(challengeId)}>{tr('Cancel channel selection')}</Button>}
    {selectionStopped && <p role="status">{tr('Channel selection stopped. You can try again.')}</p>}
    {challengeId && ['WAITING_FOR_BOT', 'WAITING_FOR_BOT_RIGHTS'].includes(status.data?.status) &&
      <p role="status">{tr('Waiting for GPoint to receive channel administrator permissions.')}</p>}
    {challengeId && status.data?.reason === 'BOT_RIGHTS' && <p role="status">{tr('Grant GPoint permission to post in the channel.')}</p>}
    {challengeId && status.data?.reason === 'ACCESS_DENIED' && <p role="alert">{tr('Channel access could not be verified. Check your administrator rights.')}</p>}
    {status.isError && challengeId && <p role="alert">{tr('Could not verify the connection yet. Retrying…')}</p>}
    {agreement.isError && <p role="alert">{tr('Could not open Telegram channel connection.')} <button onClick={() => void agreement.refetch()}>{tr('Retry')}</button></p>}
    {error && <p role="alert">{tr(error === 'busy' ? 'Telegram is still handling the previous selection. Close the Telegram dialog and try again.' : error === 'telegram' ? 'Update Telegram to connect a channel.' : 'Could not open Telegram channel connection.')}</p>}
  </section>;
}
