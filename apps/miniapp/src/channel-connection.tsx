import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { creatorAgreement, openTelegramStartChannel, startTelegramChannelConnection, telegramChannelConnectionStatus } from './api/client';
import { tr } from './i18n';
import { Button } from './ui/components';

export function ChannelConnection({ onConnected, previousChannelTitle }: { onConnected: () => void; previousChannelTitle?: string }) {
  const client = useQueryClient();
  const agreement = useQuery({ queryKey: ['creator-agreement'], queryFn: creatorAgreement, retry: false });
  const [challengeId, setChallengeId] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  const status = useQuery({ queryKey: ['creator-channel-start-status', challengeId],
    queryFn: () => telegramChannelConnectionStatus(challengeId), enabled: !!challengeId,
    refetchInterval: 1500, retry: false });
  useEffect(() => {
    if (!challengeId) return;
    if (status.data?.status === 'CONNECTED') {
      setChallengeId('');
      void client.invalidateQueries({ queryKey: ['creator-me'] });
      void client.invalidateQueries({ queryKey: ['telegram-channel'] });
      onConnected();
    } else if (status.data?.status === 'FAILED') { setChallengeId(''); setError(true); }
  }, [challengeId, status.data?.status, client, onConnected]);
  const connect = async (recoverPrevious = false) => {
    if (opening || agreement.isLoading) return;
    setOpening(true); setError(false); setChallengeId('');
    try {
      const result = await startTelegramChannelConnection(agreement.data?.agreement?.version, recoverPrevious);
      if (result.status === 'CONNECTED') { await client.invalidateQueries({ queryKey: ['creator-me'] }); await client.invalidateQueries({ queryKey: ['telegram-channel'] }); onConnected(); return; }
      setChallengeId(result.challengeId);
      if (!recoverPrevious) openTelegramStartChannel();
    } catch { setChallengeId(''); setError(true); }
    finally { setOpening(false); }
  };
  return <section className="account channel-connection" aria-label={tr('Connect Telegram channel')}>
    <h1>{tr('Connect your Telegram channel')}</h1>
    <p className="profile-bio">{tr('Choose your channel and grant the GPoint bot administrator rights to automatically import posts.')}</p>
    <p className="profile-bio">{tr('By connecting a channel, you confirm rights, adult age and consent for depicted people, and that eligible text, photos and videos are public and non-confidential. You authorize GPoint to process them with AI for import.')}{agreement.data?.agreement && <> {tr('You also accept the')} <a href={agreement.data.agreement.url} target="_blank" rel="noopener noreferrer">{tr('Creator Agreement terms')}</a>.</>}</p>
    <Button onClick={() => void connect()} disabled={opening || agreement.isLoading}>{tr('Connect channel')}</Button>
    {previousChannelTitle && <Button variant="secondary" onClick={() => void connect(true)} disabled={opening || agreement.isLoading}>{tr('Verify previous channel')}: {previousChannelTitle}</Button>}
    {challengeId && <p role="status">{tr('Verifying connection…')}</p>}
    {error && <p role="alert">{tr('Could not open Telegram channel connection.')}</p>}
  </section>;
}
