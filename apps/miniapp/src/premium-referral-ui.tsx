import { getLanguage } from "./i18n";
import { tr } from "./i18n";
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createPremiumInvoice, openGiftInvoice, premiumState, setPremiumRenewal } from './api/client';
import { durationLabel, shareReferral, useUserAccess, useUserReferrals } from './user-referral-client';
import {
  ChevronLeft,
  ChevronDown,
  Check,
  Crown,
  UserPlus,
  Users,
} from "lucide-react";
import type { PremiumPreviewState } from "./premium-referral-fixtures.js";
import { ProfilePointsSummary } from './points-ui';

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
  return <button className="gpoint-button gpoint-button-primary premium-purchase-button" type="button" disabled>{tr("Subscribe")}</button>;
}

function DevPreviewNote() {
  return <span className="premium-referral-preview-note">{tr("Development preview fixture")}</span>;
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
  const subscribe = async (planVersion?: string) => {
    setAction(true); setNotice('');
    try {
      const invoice = await createPremiumInvoice(planVersion);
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
  const [upgradeHelp, setUpgradeHelp] = useState(false);
  const { premium, action, notice, subscribe, renewal } = usePremiumPurchase(expanded && !previewState);
  const data = access.data;
  const live = data && data.status !== "UNAVAILABLE" && !access.isError;
  const liveState: PremiumPreviewState | null = !live ? null : data.status === "SUBSCRIPTION_ACTIVE" ? "subscription-active" : data.status === "EXPIRED" ? "trial-ended" : data.status === "BONUS_ACTIVE" ? "bonus-active" : data.status === "ENDING_SOON" ? "ending-soon" : data.status === "FREE_TRIAL" ? "free-trial" : null;
  const state = previewState ?? liveState;
  const loading = !previewState && access.isPending;
  const seconds = live && data.expiresAt ? Math.max(0, Math.ceil((Date.parse(data.expiresAt) - Date.parse(data.serverNow) - access.elapsedMs) / 1000)) : undefined;
  const remaining = previewState ? (longTimerPreview ? "30 days" : premiumDetails[previewState].remaining) : seconds !== undefined ? durationLabel(seconds) : undefined;
  const active = state === "subscription-active";
  const hasPoints = !previewState && !!data?.points && data.status !== "UNAVAILABLE";
  const currentPlan = data?.status === 'SUBSCRIPTION_ACTIVE'
    ? data.points?.tier ?? (premium.data ? premium.data.planVersion === 'gpoint-premium-monthly-v1' ? 'premium' : 'plus' : null)
    : data && ['FREE_TRIAL', 'ENDING_SOON', 'BONUS_ACTIVE'].includes(data.status) ? 'free' : null;
  const showFree = currentPlan === 'free' && !previewState;
  return <div className="premium-card-frame">
    <section className="profile-premium-card" aria-label={tr(hasPoints ? "Points" : "GPoint Premium")} data-premium-state={loading ? "loading" : state ?? "unavailable"} aria-busy={loading}>
      {loading ? <div className="premium-card-skeleton" aria-label={tr("Loading Premium")} role="status"><span/><span/><span/></div> : <>
        {!hasPoints && <header className="premium-card-heading">
          <span className="profile-premium-icon" aria-hidden="true"><Crown size={22} strokeWidth={1.8} /></span>
          <div className="premium-card-intro"><strong className="premium-card-title">{tr(hasPoints ? "Points" : "GPoint Premium")}</strong>{!hasPoints && <span>{tr("An exclusive experience.")}</span>}</div>
          {active && <span className="premium-state-indicator gpoint-status-success">{tr("Active")}</span>}
        </header>}
        {!hasPoints && <p className="premium-card-description">{state === "trial-ended" ? tr("Your free access has ended.") : active ? tr("Your subscription is active.") : remaining ? tr("{remaining} of free access remaining.", { remaining }) : tr("Explore access to AI conversations and referral rewards.")}</p>}
        {hasPoints && data && <ProfilePointsSummary access={data} elapsedMs={access.elapsedMs} />}
        <button className="premium-explore-button" type="button" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); setUpgradeHelp(false); }}>
          {tr(expanded ? 'Hide plans' : 'Explore plans')} <ChevronDown size={18} aria-hidden="true" className={expanded ? 'is-expanded' : undefined} />
        </button>
        {!previewState && access.isError && <div className="premium-refresh">
          {access.isError && <span role="status">{tr("Couldn’t load your subscription details.")}</span>}
          <button className="premium-retry" type="button" disabled={access.isFetching} onClick={() => void access.refetch()}>{tr(access.isFetching ? "Refreshing…" : "Refresh status")}</button>
        </div>}
        {expanded && <div className="premium-information">
          <p>{tr("All plans include AI conversations during your access period. Invite friends to earn extra free access.")}</p>
          {!previewState && premium.isPending && !premium.isError && <p role="status">{tr("Loading subscription details…")}</p>}
          {!previewState && premium.isError && <p role="status">{tr("Subscription details unavailable.")} <button className="premium-retry" type="button" onClick={() => void premium.refetch()}>{tr("Retry")}</button></p>}
          {!previewState && premium.data && <div>
            {premium.data.plans ? <>
              <div className="premium-plan-list">
                {showFree && premium.data.freeDailyPoints !== undefined && <article className="premium-plan-option premium-plan-free is-current" aria-label={tr('Free')}>
                  <strong>{tr('Free')}</strong><span className="premium-current-plan"><Check size={15} aria-hidden="true" />{tr('Current plan')}</span>
                  <p>{tr('{count} messages / day', { count: premium.data.freeDailyPoints })} · 72 {tr('hours')}</p>
                </article>}
                {premium.data.plans.map(plan => {
                  const tier = plan.id === 'gpoint-premium-monthly-v1' ? 'premium' : 'plus';
                  const isCurrent = currentPlan === tier;
                  const upgrading = currentPlan === 'plus' && tier === 'premium';
                  return <article className={'premium-plan-option' + (isCurrent ? ' is-current' : '')} key={plan.id}>
                  <strong>{tier === 'premium' ? 'Premium' : 'Plus'}</strong>
                  {isCurrent && <span className="premium-current-plan"><Check size={15} aria-hidden="true" />{tr('Current plan')}</span>}
                  <span className="premium-plan-price">{plan.id === 'gpoint-premium-monthly-v1' ? '~$19.99' : '~$9.99'}</span>
                  <p>{tr('{count} messages / day', { count: plan.dailyPoints })} · 30 {tr('days')}</p>
                  <p>{plan.priceStars} Stars</p>
                  {!isCurrent && upgrading && <button className="gpoint-button gpoint-button-primary" type="button" disabled={action}
                    aria-expanded={upgradeHelp} onClick={() => { if (plan.purchaseAvailable && plan.priceStars !== null) void subscribe(plan.id); else setUpgradeHelp(!upgradeHelp); }}>{tr('Upgrade')}</button>}
                  {!isCurrent && upgrading && upgradeHelp && <p role="status">{tr('To change plans, cancel renewal and subscribe to the new plan after the paid period ends.')}</p>}
                  {!isCurrent && !upgrading && plan.purchaseAvailable && plan.priceStars !== null && <button className="gpoint-button gpoint-button-primary" type="button" disabled={action}
                    onClick={() => void subscribe(plan.id)}>{tr('Subscribe')} · {plan.priceStars} Stars</button>}
                </article>; })}
              </div>
              <p>{tr('The money equivalent varies by region and platform. Payment is in Telegram Stars.')}</p>
              {premium.data.status === 'ACTIVE' && <p>{premium.data.planVersion === 'gpoint-premium-monthly-v1' ? 'Premium' : 'Plus'} · {premium.data.subscriptionPriceStars} Stars</p>}
              {premium.data.status === 'ACTIVE' && !(currentPlan === 'plus' && upgradeHelp) && <p>{tr('To change plans, cancel renewal and subscribe to the new plan after the paid period ends.')}</p>}
              {premium.data.renewalNeedsCancellation && <button className="gpoint-button gpoint-button-secondary" type="button" disabled={action} onClick={() => void renewal(true)}>{tr('Cancel renewal')}</button>}
            </> : <p>{premium.data.planVersion === 'gpoint-pro-reserved-v1' ? tr('Paid subscription · 30 days') : tr("GPoint Plus · 30 days")}{(premium.data.status === 'ACTIVE' ? premium.data.subscriptionPriceStars : premium.data.priceStars) != null ? ` · ${premium.data.status === 'ACTIVE' ? premium.data.subscriptionPriceStars : premium.data.priceStars} Stars` : ''}</p>}
            {premium.data.status === 'ACTIVE' && <>
              {premium.data.expiresAt && <p>{tr("Paid access until")} {new Date(premium.data.expiresAt).toLocaleDateString(getLanguage())}</p>}
              <p>{tr("Auto-renewal:")} {tr(premium.data.renewalStatus === 'UNKNOWN' ? 'Unknown' : premium.data.renewalStatus === 'ON' ? 'On' : 'Off')}</p>
              {premium.data.renewalStatus !== 'UNKNOWN' && <button className="gpoint-button gpoint-button-secondary" type="button" disabled={action} onClick={() => void renewal(premium.data!.renewalStatus === 'ON')}>{tr(premium.data.renewalStatus === 'ON' ? 'Cancel renewal' : 'Resume renewal')}</button>}
            </>}
            {premium.data.status === 'PENDING' && <p role="status">{tr("Payment pending")}</p>}
            {!premium.data.plans && premium.data.status !== 'ACTIVE' && premium.data.purchaseAvailable && premium.data.priceStars !== null && <button className="gpoint-button gpoint-button-primary" type="button" disabled={action} onClick={() => void subscribe('premium-monthly-v1')}>{tr("Subscribe")}</button>}
            {!premium.data.purchaseAvailable && premium.data.status !== 'ACTIVE' && <p>{tr("Purchasing is unavailable.")}</p>}
          </div>}
          {!previewState && premium.data?.termsUrl && <p><a href={premium.data.termsUrl} target="_blank" rel="noopener noreferrer">{tr("Purchase and refund terms")}</a></p>}
          {!previewState && premium.data?.supportUrl && <p><a href={premium.data.supportUrl}>{tr("Payment support")}</a></p>}
          {notice && <p role="status">{tr(notice)}</p>}
          <button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>{tr("Invite a friend")}</button>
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
  return <div className="user-referral-metric"><strong className={highlight ? "is-accent" : undefined}>{value}</strong><span>{tr(label)}</span></div>;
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
  return <section className="user-referral-screen" aria-label={tr("Invite friends")}>
    <header className="user-referral-header">
      <button className="gpoint-back-button" type="button" aria-label={tr("Back")} onClick={onBack}><ChevronLeft size={22} strokeWidth={1.8} aria-hidden="true" /></button>
      <h1>{tr("Invite friends")}</h1>
    </header>
    {historyPreview && <DevPreviewNote />}
    <section className="user-referral-card" aria-label={tr("Referral invitation")}>
      <div className="user-referral-card-heading"><span className="user-referral-icon" aria-hidden="true"><Users size={20} strokeWidth={1.8} /></span><div><h2>{tr("Get 3 free days")}</h2><p>{tr("Invite friends to GPoint and earn extra time with your favorite AI models.")}</p></div></div>
      <div className="user-referral-actions">
        <button className="gpoint-button gpoint-button-primary" type="button" disabled={!link} onClick={() => void share()} title={!link ? tr("Your invitation link is not available yet") : undefined}><UserPlus size={17} aria-hidden="true" />{tr("Share invite link")}</button>
        <button className="gpoint-button gpoint-button-secondary" type="button" disabled={!link} onClick={() => void copy()} title={!link ? tr("Your invitation link is not available yet") : undefined}>{tr("Copy link")}</button>
      </div>
      {!link && <p className="user-referral-unavailable" role="status">{tr("Personal invitation links aren’t available yet.")}</p>}

          {notice && <p role="status">{tr(notice)}</p>}
      {!!data?.pending && <p role="status">{tr("Pending rewards:")} {data.pending}</p>}
    </section>
    <section className="user-referral-how" aria-label={tr("How it works")}>
      <h2>{tr("How it works")}</h2>
      <ol>
        <li><span>1</span><div><strong>{tr("Invite a friend")}</strong><p>{tr("Share your personal invitation link with someone who is new to GPoint.")}</p></div></li>
        <li><span>2</span><div><strong>{tr("Your friend starts chatting")}</strong><p>{tr("Your friend sends at least 5 messages, receives AI replies and returns to chat at least 24 hours later.")}</p></div></li>
        <li><span>3</span><div><strong>{tr("Get 3 free days")}</strong><p>{tr("Enjoy 3 extra days of AI conversations once your friend qualifies.")}</p></div></li>
      </ol>
      <p className="user-referral-contract-note">{tr("Referral rewards are free chat time. No purchase is required.")}</p>
    </section>
    <section className="user-referral-statistics" aria-label={tr("Referral statistics")}>
      <div className="user-referral-section-heading"><h2>{tr("Your progress")}</h2><span>{tr("This month")}</span></div>
      <div className="user-referral-metric-grid">
        <ReferralMetric label="Invited friends" value={values[0]} />
        <ReferralMetric label="Active referrals" value={values[1]} />
        <ReferralMetric label="Days earned" value={values[2]} />
        <ReferralMetric label="Free days remaining" value={values[3]} highlight />
      </div>
    </section>
    <section className="user-referral-history" aria-label={tr("Referral history")}>
      <h2>{tr("Referral history")}</h2>
      {historyPreview ? <div className="user-referral-history-list">{referralPreviewRows.map((row) => <article className="user-referral-history-row" key={row.name}><span className="user-referral-history-avatar" aria-hidden="true">{row.name.slice(-2)}</span><span className="user-referral-history-copy"><strong>{row.name}</strong><small>{row.date}</small></span><span className={`user-referral-status status-${row.status.toLowerCase().replaceAll(" ", "-")}`}>{row.status}</span></article>)}</div> : rows.length ? <div className="user-referral-history-list">{rows.map(row => <article className="user-referral-history-row" key={row.key}><span className="user-referral-history-copy"><strong>{row.label}</strong><small>{tr("Joined")} {new Date(row.joinedAt).toLocaleDateString(getLanguage(), { timeZone: "UTC" })}{row.rewardedAt ? " · +3 days" : ""}</small></span><span className="user-referral-status">{tr(statusLabel(row.status))}</span></article>)}</div> : <div className="user-referral-empty"><Users size={21} aria-hidden="true" /><p>{tr(history.isError ? "Referral history unavailable." : "No referrals yet.")}</p></div>}
      {history.hasNextPage && <button className="gpoint-button" type="button" onClick={() => void history.fetchNextPage()}>{tr("Load more")}</button>}
      {rewardNotice && <p role="status">{tr("Referral reward applied · +3 days")}</p>}
    </section>
  </section>;
}

function PlanPurchaseButtons({ premium, action, subscribe }: {
  premium: ReturnType<typeof usePremiumPurchase>['premium']['data']; action: boolean;
  subscribe: (plan?: string) => Promise<void>;
}) {
  if (!premium) return null;
  if (premium.plans) return <>{premium.plans.filter(plan => plan.purchaseAvailable && plan.priceStars !== null).map(plan =>
    <button key={plan.id} className="gpoint-button gpoint-button-primary" type="button" disabled={action}
      onClick={() => void subscribe(plan.id)}>{plan.id === 'gpoint-premium-monthly-v1' ? 'Premium' : 'Plus'} · {plan.priceStars} Stars</button>)}</>;
  return premium.purchaseAvailable && premium.priceStars !== null ?
    <button className="gpoint-button gpoint-button-primary" type="button" disabled={action}
      onClick={() => void subscribe('premium-monthly-v1')}>{tr('Subscribe')} · {premium.priceStars} Stars</button> : null;
}

export function TrialEndedPanel({ onInviteFriends, preview = false }: { onInviteFriends: () => void; preview?: boolean }) {
  const { premium, action, notice, subscribe } = usePremiumPurchase(!preview);
  const canPurchase = !preview && premium.data?.purchaseAvailable && premium.data.priceStars !== null;
  return <aside className="trial-ended-preview" role="region" aria-label={tr("Free access ended preview")}>
    <div className="trial-ended-preview-heading"><span aria-hidden="true"><Crown size={18} /></span><div><h2>{tr("Keep chatting")}</h2><p>{tr("Your free access has ended. Subscribe or invite a friend to continue chatting.")}</p></div></div>
    <div className="trial-ended-preview-actions">{canPurchase ? <PlanPurchaseButtons premium={premium.data} action={action} subscribe={subscribe} /> : <DisabledPurchaseButton />}<button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>{tr("Invite a friend")}</button></div>

          {notice && <p role="status">{tr(notice)}</p>}
    <small>{tr("Get 3 extra free days per active referral.")}</small>
    {preview && <DevPreviewNote />}
  </aside>;
}

export function PointsExhaustedPanel({ plus, onInviteFriends }: { plus: boolean; onInviteFriends: () => void }) {
  const { premium, action, notice, subscribe } = usePremiumPurchase(!plus);
  return <aside className="trial-ended-preview" role="region" aria-label={tr('Points limit reached')}>
    <div className="trial-ended-preview-heading"><span aria-hidden="true"><Crown size={18} /></span>
      <div><h2>{tr('Points limit reached')}</h2><p>{tr('Your daily Points are used. They refresh at the next daily reset.')}</p></div>
    </div>
    {!plus && <div className="trial-ended-preview-actions">
      <PlanPurchaseButtons premium={premium.data} action={action} subscribe={subscribe} />
      <button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>{tr('Invite a friend')}</button>
    </div>}
    {notice && <p role="status">{tr(notice)}</p>}
  </aside>;
}
