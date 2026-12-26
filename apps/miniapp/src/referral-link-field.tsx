import { Copy } from 'lucide-react';
import { tr } from './i18n';

export function ReferralLinkField({ link, onNotice, unavailable }: {
  link?: string | null;
  onNotice: (notice: string) => void;
  unavailable?: string;
}) {
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); onNotice('Link copied'); }
    catch { onNotice('Could not copy link'); }
  };
  return <div className="referral-link-field">
    <span className="referral-link-label">{tr('Your invite link')}</span>
    <div className="referral-link-value">
      <span title={link ?? undefined}>{link ? link.replace(/^https?:\/\//, '') : unavailable ? tr(unavailable) : '—'}</span>
      <button type="button" className="referral-link-copy" aria-label={tr('Copy link')} title={tr('Copy link')}
        disabled={!link} onClick={() => void copy()}><Copy size={17} strokeWidth={1.8} aria-hidden="true" /></button>
    </div>
  </div>;
}
