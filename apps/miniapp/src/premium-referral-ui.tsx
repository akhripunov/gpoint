import {
  CalendarClock,
  Check,
  ChevronLeft,
  Crown,
  Star,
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

function DevPreviewNote() {
  return <span className="premium-referral-preview-note">Development preview fixture</span>;
}

function DisabledPurchaseButton({ children = "Subscribe", icon = false }: { children?: string; icon?: boolean }) {
  return <button className="gpoint-button gpoint-button-primary premium-purchase-button" type="button" disabled title="Subscription management is not available in this UI stage">{icon && <Star size={15} strokeWidth={1.9} aria-hidden="true" />}<span>{children}</span></button>;
}

export function PremiumCard({ previewState, onInviteFriends, longTimerPreview = false }: { previewState: PremiumPreviewState | null; onInviteFriends: () => void; longTimerPreview?: boolean }) {
  const details = previewState ? premiumDetails[previewState] : null;
  const remaining = longTimerPreview && previewState === "bonus-active" ? "30 days" : details?.remaining;
  return <div className="premium-card-frame">
    <section className={`profile-premium-card${details ? " is-preview" : " is-unavailable"}`} aria-label="GPoint Premium" data-premium-state={previewState ?? "unavailable"}>
      <header className="premium-card-heading">
        <span className="profile-premium-icon" aria-hidden="true"><Crown size={20} strokeWidth={1.8} /></span>
        <strong className="premium-card-title">GPoint Premium</strong>
        <span className={`premium-state-indicator gpoint-status-${details?.tone ?? "neutral"}`}>{details?.state ?? "Status unavailable"}</span>
      </header>
      {!details && <div className="premium-unavailable-content"><p>Your Premium details will appear here.</p><DisabledPurchaseButton /></div>}
      {remaining && <div className="premium-time-row">
        <div className="premium-time-copy"><span>Free access ends in</span><strong>{remaining}</strong></div>
        {previewState === "free-trial" && <DisabledPurchaseButton icon />}
      </div>}
      {details?.description && <div className="premium-state-copy">
        {previewState === "trial-ended" && <h2>Keep chatting</h2>}
        <p>{details.description}</p>
        {details.renewal && <span className="premium-renewal"><CalendarClock size={15} aria-hidden="true" />{details.renewal}</span>}
      </div>}
      {details?.progress !== undefined && !longTimerPreview && <div className="premium-progress-track" role="progressbar" aria-label={previewState === "bonus-active" ? "Current free access interval remaining" : "Free trial remaining"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={details.progress} aria-valuetext={details.progressText}><span style={{ width: `${details.progress}%` }} /></div>}
      {details?.reward && <p className="premium-referral-reward"><Check size={16} aria-hidden="true" />{details.reward}</p>}
      {previewState === "ending-soon" && <div className="premium-card-actions">
        <DisabledPurchaseButton icon />
        <button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>Invite a friend</button>
      </div>}
      {previewState === "ending-soon" && <small className="premium-ending-note">Get +3 free days per active referral.</small>}
      {previewState === "trial-ended" && <div className="premium-ended-actions">
        <DisabledPurchaseButton icon />
        <span>or</span>
        <button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>Invite a friend</button>
        <small>Get 3 extra free days per active referral.</small>
      </div>}
      {previewState === "subscription-active" && <div className="premium-card-actions"><DisabledPurchaseButton>Manage subscription</DisabledPurchaseButton></div>}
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
  const values = historyPreview ? ["4", "1", "3 days", "8 days"] : ["—", "—", "—", "—"];
  return <section className="user-referral-screen" aria-label="Invite friends">
    <header className="user-referral-header">
      <button className="gpoint-back-button" type="button" aria-label="Back" onClick={onBack}><ChevronLeft size={22} strokeWidth={1.8} aria-hidden="true" /></button>
      <h1>Invite friends</h1>
    </header>
    {historyPreview && <DevPreviewNote />}
    <section className="user-referral-card" aria-label="Referral invitation">
      <div className="user-referral-card-heading"><span className="user-referral-icon" aria-hidden="true"><Users size={20} strokeWidth={1.8} /></span><div><h2>Get 3 free days</h2><p>Invite friends to GPoint and earn extra time with your favorite AI models.</p></div></div>
      <div className="user-referral-actions">
        <button className="gpoint-button gpoint-button-primary" type="button" disabled title="Your invitation link is not available yet"><UserPlus size={17} aria-hidden="true" />Share invite link</button>
        <button className="gpoint-button gpoint-button-secondary" type="button" disabled title="Your invitation link is not available yet">Copy link</button>
      </div>
      <p className="user-referral-unavailable" role="status">Personal invitation links aren’t available yet.</p>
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
      {historyPreview ? <div className="user-referral-history-list">{referralPreviewRows.map((row) => <article className="user-referral-history-row" key={row.name}><span className="user-referral-history-avatar" aria-hidden="true">{row.name.slice(-2)}</span><span className="user-referral-history-copy"><strong>{row.name}</strong><small>{row.date}</small></span><span className={`user-referral-status status-${row.status.toLowerCase().replaceAll(" ", "-")}`}>{row.status}</span></article>)}</div> : <div className="user-referral-empty"><Users size={21} aria-hidden="true" /><p>No referrals yet.</p></div>}
    </section>
  </section>;
}

export function TrialEndedPanel({ onInviteFriends }: { onInviteFriends: () => void }) {
  return <aside className="trial-ended-preview" role="region" aria-label="Free access ended preview">
    <div className="trial-ended-preview-heading"><span aria-hidden="true"><Crown size={18} /></span><div><h2>Keep chatting</h2><p>Your free access has ended. Subscribe or invite a friend to continue chatting.</p></div></div>
    <div className="trial-ended-preview-actions"><DisabledPurchaseButton /><button className="gpoint-button gpoint-button-secondary" type="button" onClick={onInviteFriends}>Invite a friend</button></div>
    <small>Get 3 extra free days per active referral.</small>
    <DevPreviewNote />
  </aside>;
}
