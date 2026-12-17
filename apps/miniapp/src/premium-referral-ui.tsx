import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createPremiumInvoice, openGiftInvoice, premiumState, setPremiumRenewal } from './api/client';
import { durationLabel, shareReferral, useUserAccess, useUserReferrals } from './user-referral-client';
import {
  ChevronLeft,
  Crown,
  UserPlus,
  Users,
} from "lucide-react";
import type { PremiumPreviewState } from "./premium-referral-fixtures.js";

type PremiumDetails = {
  state: string;
  tone: "warm" | "success" | "neutral";
  remaining?: string;
  progress?: number;
  progressText?: string;
  description?: string;
  reward?: string;
  renewal?: string;
};

const premiumDetails: Record<PremiumPreviewState, PremiumDetails> = {
  "free-trial": { state: "Free trial", tone: "warm", remaining: "2 days 14 hours", progress: 86, progressText: "2 days 14 hours remain in the 3-day free period." },
  "ending-soon": { state: "Ending soon", tone: "warm", remaining: "14 hours left", progress: 19, progressText: "14 hours remain in the 3-day free period." },
  "trial-ended": { state: "Trial ended", tone: "neutral", description: "Subscribe or invite a friend to continue chatting with your favorite AI models." },
  "bonus-active": { state: "Bonus active", tone: "success", remaining: "8 days 12 hours", progress: 71, progressText: "8 days 12 hours remain in this 12-day preview interval.", reward: "Referral reward applied · +3 days" },
  "subscription-active": { state: "Active", tone: "success", description: "Your subscription is active.", renewal: "Renews on January 12, 2027" },
};

function DisabledPurchaseButton() {
  return <button className="gpoint-button gpoint-button-primary premium-purchase-button" type="button" disabled>Subscribe</button>;
}

function DevPreviewNote() {
  return <span className="premium-referral-preview-note">Development preview fixture</span>;
}

function usePremiumPurchase(enabled: boolean) {
  const queryClient = useQueryClient();
  const premium = useQuery({ queryKey: ['premium-state'], queryFn: premiumState, enabled, retry: false });
  const [action, setAction] = useState(false);
  const [notice, setNotice] = useState('');
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['premium-state'] });
    void queryClient.invalidateQueries({ queryKey: ['user-access'] });
  };
  const subscribe = async () => {
    setAction(true); setNotice('');
    try {
      const invoice = await createPremiumInvoice();
      const opened = openGiftInvoice(invoice.invoiceUrl, status => {
        setNotice(status === 'paid' || status === 'pending' ? 'Payment awaiting server confirmation.' : status === 'cancelled' ? 'Payment canceled.' : 'Payment failed.');
        refresh();
      });
      if (!opened) setNotice('Telegram payments are unavailable in this client.');
    } catch { setNotice('Could not open the invoice. Please try again.'); }
    finally { setAction(false); }
  };
  const renewal = async (canceled: boolean) => {
    setAction(true); setNotice('');
    try { await setPremiumRenewal(canceled); refresh(); }
    catch { setNotice('Could not update renewal. Please try again.'); }
    finally { setAction(false); }
  };
  return { premium, action, notice, subscribe, renewal };
}

export function PremiumCard({ previewState, onInviteFriends, longTimerPreview = false }: { previewState: PremiumPreviewState | null; onInviteFriends: () => void; longTimerPreview?: boolean }) {
  const access = useUserAccess(!previewState);
  const [expanded, setExpanded] = useState(false);
  const { premium, action, notice, subscribe, renewal } = usePremiumPurchase(expanded && !previewState);
  const data = access.data;
  const live = data && data.status !== "UNAVAILABLE" && !access.isError;
  const liveState: PremiumPreviewState | null = !live ? null : data.status === "SUBSCRIPTION_ACTIVE" ? "subscription-active" : data.status === "EXPIRED" ? "trial-ended" : data.status === "BONUS_ACTIVE" ? "bonus-active" : data.status === "ENDING_SOON" ? "ending-soon" : data.status === "FREE_TRIAL" ? "free-trial" : null;
  const state = previewState ?? liveState;
  const loading = !previewState && access.isPending;
  const seconds = live && data.expiresAt ? Math.max(0, Math.ceil((Date.parse(data.expiresAt) - Date.parse(data.serverNow) - access.elapsedMs) / 1000)) : undefined;
  const remaining = previewState ? (longTimerPreview ? "30 days" : premiumDetails[previewState].remaining) : seconds !== undefined ? durationLabel(seconds) : undefined;
  const active = state === "subscription-active";
  return <div className="premium-card-frame">
    <section className="profile-premium-card" aria-label="GPoint Premium" data-premium-state={loading ? "loading" : state ?? "unavailable"} aria-busy={loading}>
      {loading ? <div className="premium-card-skeleton" aria-label="Loading Premium" role="status"><span/><span/><span/></div> : <>
        <header className="premium-card-heading">
          <span className="profile-premium-icon" aria-hidden="true"><Crown size={22} strokeWidth={1.8} /></span>
          <div className="premium-card-intro"><strong className="premium-card-title">GPoint Premium</strong><span>An exclusive experience.</span></div>
          {active && <span className="premium-state-indicator gpoint-status-success">Active</span>}
        </header>
        <p className="premium-card-description">{state === "trial-ended" ? "Your free access has ended." : active ? "Your subscription is active." : remaining ? remaining + " of free access remaining." : "Explore access to AI conversations and referral rewards."}</p>
        <button className="premium-explore-button" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Explore Premium <span aria-hidden="true">›</span></button>
        {!previewState && access.isError && <div className="premium-refresh">
          {access.isError && <span role="status">Couldn’t load your subscription details.</span>}
          <button className="premium-retry" type="button" disabled={access.isFetching} onClick={() => void access.refetch()}>{access.isFetching ? "Refreshing…" : "Refresh status"}</button>
        </div>}
        {expanded && <div className="premium-information">
          <p>Premium provides access to AI conversations. Invite friends to earn extra free access.</p>
          {!previewState && premium.isPending && !premium.isError && <p role="status">Loading subscription details…</p>}
          {!previewState && premium.isError && <p role="status">Subscription details unavailable. <button className="premium-retry" type="button" onClick={() => void premium.refetch()}>Retry</button></p>}
          {!previewState && premium.data && <div>
            <p>GPoint Plus · 30 days{(premium.data.status === 'ACTIVE' ? premium.data.subscriptionPriceStars : premium.data.priceStars) != null ? ` · ${premium.data.status === 'ACTIVE' ? premium.data.subscriptionPriceStars : premium.data.priceStars} Stars` : ''}</p>
            {premium.data.status === 'ACTIVE' && <>
              {premium.data.expiresAt && <p>Paid access until {new Date(premium.data.expiresAt).toLocaleDateString()}</p>}
              <p>Auto-renewal: {premium.data.renewalStatus === 'UNKNOWN' ? 'Unknown' : premium.data.renewalStatus === 'ON' ? 'On' : 'Off'}</p>
              {premium.data.renewalStatus !== 'UNKNOWN' && <button className="gpoint-button gpoint-button-secondary" type="button" disabled={action} onClick={() => void renewal(premium.data!.renewalStatus === 'ON')}>{premium.data.renewalStatus === 'ON' ? 'Cancel renewal' : 'Resume renewal'}</button>}
            </>}
            {premium.data.status === 'PENDING' && <p role="status">Payment pending</p>}
            {premium.data.status !== 'ACTIVE' && premium.data.purchaseAvailable && premium.data.priceStars !== null && <button className="gpoint-button gpoint-button-primary" type="button" disabled={action} onClick={() => void subscribe()}>Subscribe</button>}
            {!premium.data.purchaseAvailable && premium.data.status !== 'ACTIVE' && <p>Purchasing is unavailable.</p>}
          </div>}
          {notice && <p role="status">{notice}</p>}
          <button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>Invite a friend</button>
        </div>}
      </>}
    </section>
    {previewState && <DevPreviewNote />}
  </div>;
}

const referralPreviewRows = [
  { name: "Friend 01", date: "Joined December 3", status: "Pending" },
  { name: "Friend 02", date: "Joined December 1", status: "Qualified" },
  { name: "Friend 03", date: "Joined November 28", status: "Reward added" },
  { name: "Friend 04", date: "Joined November 25", status: "Not eligible" },
];

function ReferralMetric({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return <div className="user-referral-metric"><strong className={highlight ? "is-accent" : undefined}>{value}</strong><span>{label}</span></div>;
}

export function UserReferralScreen({ onBack, historyPreview }: { onBack: () => void; historyPreview: "populated" | null }) {
  const { summary, history } = useUserReferrals(!historyPreview);
  const data = summary.data?.available ? summary.data : undefined;
  const [notice, setNotice] = useState("");
  const [rewardNotice, setRewardNotice] = useState(false);
  useEffect(() => {
    const id = data?.lastRewardId;
    if (!id) return;
    try {
      if (localStorage.getItem('gpoint.referral-notice') === id) return;
      localStorage.setItem('gpoint.referral-notice', id);
      setRewardNotice(true);
    } catch { /* Notification storage is optional. */ }
  }, [data?.lastRewardId]);
  const link = data?.link;
  const values = historyPreview ? ["4", "1", "3 days", "8 days"] : [
    data?.invited?.toString() ?? "—", data?.active?.toString() ?? "—",
    data?.earnedSeconds !== undefined ? durationLabel(data.earnedSeconds) : "—",
    data?.freeSeconds != null ? durationLabel(data.freeSeconds) : "—"];
  const rows = history.data?.pages.flatMap(page => page.items) ?? [];
  const copy = async () => { if (!link) return; try { await navigator.clipboard.writeText(link); setNotice("Link copied"); } catch { setNotice("Could not copy link"); } };
  const share = async () => { if (!link) return; try { await shareReferral(link); setNotice(""); } catch { setNotice("Sharing is unavailable"); } };
  const statusLabel = (status: string) => ({ PENDING: "Pending", QUALIFYING: "Qualifying", QUALIFIED: "Qualified", REWARD_PENDING: "Reward pending", REWARDED: "Reward added", UNDER_REVIEW: "Under review", NOT_ELIGIBLE: "Not eligible" }[status] ?? "Unavailable");
  return <section className="user-referral-screen" aria-label="Invite friends">
    <header className="user-referral-header">
      <button className="gpoint-back-button" type="button" aria-label="Back" onClick={onBack}><ChevronLeft size={22} strokeWidth={1.8} aria-hidden="true" /></button>
      <h1>Invite friends</h1>
    </header>
    {historyPreview && <DevPreviewNote />}
    <section className="user-referral-card" aria-label="Referral invitation">
      <div className="user-referral-card-heading"><span className="user-referral-icon" aria-hidden="true"><Users size={20} strokeWidth={1.8} /></span><div><h2>Get 3 free days</h2><p>Invite friends to GPoint and earn extra time with your favorite AI models.</p></div></div>
      <div className="user-referral-actions">
        <button className="gpoint-button gpoint-button-primary" type="button" disabled={!link} onClick={() => void share()} title={!link ? "Your invitation link is not available yet" : undefined}><UserPlus size={17} aria-hidden="true" />Share invite link</button>
        <button className="gpoint-button gpoint-button-secondary" type="button" disabled={!link} onClick={() => void copy()} title={!link ? "Your invitation link is not available yet" : undefined}>Copy link</button>
      </div>
      {!link && <p className="user-referral-unavailable" role="status">Personal invitation links aren’t available yet.</p>}
      {notice && <p role="status">{notice}</p>}
      {!!data?.pending && <p role="status">Pending rewards: {data.pending}</p>}
    </section>
    <section className="user-referral-how" aria-label="How it works">
      <h2>How it works</h2>
      <ol>
        <li><span>1</span><div><strong>Invite a friend</strong><p>Share your personal invitation link with someone who is new to GPoint.</p></div></li>
        <li><span>2</span><div><strong>Your friend starts chatting</strong><p>Your friend sends at least 5 messages, receives AI replies and returns to chat at least 24 hours later.</p></div></li>
        <li><span>3</span><div><strong>Get 3 free days</strong><p>Enjoy 3 extra days of AI conversations once your friend qualifies.</p></div></li>
      </ol>
      <p className="user-referral-contract-note">Referral rewards are free chat time. No purchase is required.</p>
    </section>
    <section className="user-referral-statistics" aria-label="Referral statistics">
      <div className="user-referral-section-heading"><h2>Your progress</h2><span>This month</span></div>
      <div className="user-referral-metric-grid">
        <ReferralMetric label="Invited friends" value={values[0]} />
        <ReferralMetric label="Active referrals" value={values[1]} />
        <ReferralMetric label="Days earned" value={values[2]} />
        <ReferralMetric label="Free days remaining" value={values[3]} highlight />
      </div>
    </section>
    <section className="user-referral-history" aria-label="Referral history">
      <h2>Referral history</h2>
      {historyPreview ? <div className="user-referral-history-list">{referralPreviewRows.map((row) => <article className="user-referral-history-row" key={row.name}><span className="user-referral-history-avatar" aria-hidden="true">{row.name.slice(-2)}</span><span className="user-referral-history-copy"><strong>{row.name}</strong><small>{row.date}</small></span><span className={`user-referral-status status-${row.status.toLowerCase().replaceAll(" ", "-")}`}>{row.status}</span></article>)}</div> : rows.length ? <div className="user-referral-history-list">{rows.map(row => <article className="user-referral-history-row" key={row.key}><span className="user-referral-history-copy"><strong>{row.label}</strong><small>Joined {new Date(row.joinedAt).toLocaleDateString("en", { timeZone: "UTC" })}{row.rewardedAt ? " · +3 days" : ""}</small></span><span className="user-referral-status">{statusLabel(row.status)}</span></article>)}</div> : <div className="user-referral-empty"><Users size={21} aria-hidden="true" /><p>{history.isError ? "Referral history unavailable." : "No referrals yet."}</p></div>}
      {history.hasNextPage && <button className="gpoint-button" type="button" onClick={() => void history.fetchNextPage()}>Load more</button>}
      {rewardNotice && <p role="status">Referral reward applied · +3 days</p>}
    </section>
  </section>;
}

export function TrialEndedPanel({ onInviteFriends, preview = false }: { onInviteFriends: () => void; preview?: boolean }) {
  const { premium, action, notice, subscribe } = usePremiumPurchase(!preview);
  const canPurchase = !preview && premium.data?.purchaseAvailable && premium.data.priceStars !== null;
  return <aside className="trial-ended-preview" role="region" aria-label="Free access ended preview">
    <div className="trial-ended-preview-heading"><span aria-hidden="true"><Crown size={18} /></span><div><h2>Keep chatting</h2><p>Your free access has ended. Subscribe or invite a friend to continue chatting.</p></div></div>
    <div className="trial-ended-preview-actions">{canPurchase ? <button className="gpoint-button gpoint-button-primary" type="button" disabled={action} onClick={() => void subscribe()}>Subscribe</button> : <DisabledPurchaseButton />}<button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>Invite a friend</button></div>
    {notice && <p role="status">{notice}</p>}
    <small>Get 3 extra free days per active referral.</small>
    {preview && <DevPreviewNote />}
  </aside>;
}
