import React, { useId, useRef } from 'react';
import { Clock, Crown } from 'lucide-react';
import { tr } from './i18n';
import type { PointsDTO, UserAccessDTO } from './api/client';

export function pointsTimeLeft(target: string, serverNow: string, elapsedMs: number): string | null {
  const ms = Date.parse(target) - Date.parse(serverNow) - elapsedMs;
  if (!Number.isFinite(ms)) return null;
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  if (minutes >= 1440) return Math.ceil(minutes / 1440) + 'd';
  if (minutes >= 60) return Math.ceil(minutes / 60) + 'h';
  return minutes + 'm';
}

// Daily allowances reset at a UTC boundary. Show hours even at the 24-hour boundary.
export function pointsRefillTimeLeft(target: string, serverNow: string, elapsedMs: number): string | null {
  const ms = Date.parse(target) - Date.parse(serverNow) - elapsedMs;
  if (!Number.isFinite(ms)) return null;
  if (ms >= 3600000) return Math.ceil(ms / 3600000) + 'h';
  return Math.max(0, Math.ceil(ms / 60000)) + 'm';
}

export function pointsTierName(tier: PointsDTO['tier']) {
  return tier === 'premium' ? 'Premium' : tier === 'plus' ? 'Plus' : 'Free';
}

export function ProfilePointsSummary({ access, elapsedMs }: { access: UserAccessDTO; elapsedMs: number }) {
  const points = access.points!;
  const expired = access.status === 'EXPIRED';
  const remaining = access.expiresAt ? pointsTimeLeft(access.expiresAt, access.serverNow, elapsedMs) : null;
  const refill = pointsRefillTimeLeft(points.resetsAt, access.serverNow, elapsedMs);
  const fraction = points.dailyLimit > 0 ? Math.max(0, Math.min(1, points.dailyRemaining / points.dailyLimit)) : 0;
  return <div className="profile-points-summary">
    <div className="profile-points-heading">
      <strong><span className="profile-points-crown" aria-hidden="true"><Crown size={19} strokeWidth={1.8} /></span>{pointsTierName(points.tier)}</strong>
      {expired ? <span>{tr('Access ended')}</span> : remaining && <span>{tr('{time} left', { time: remaining })}</span>}
    </div>
    <div className="profile-points-amount-row">
      <div>
        <div className="profile-points-balance">{expired ? points.extraRemaining : points.remaining} <span>pts</span></div>
        {!expired && <p className="profile-points-equivalence">{tr('1 Point = 1 message')}</p>}
      </div>
      {!expired && <span className="profile-points-daily">{tr('{remaining} / {limit} daily', { remaining: points.dailyRemaining, limit: points.dailyLimit })}</span>}
    </div>
    {!expired ? <>
      <div className="profile-points-track" role="progressbar" aria-label={tr('Daily Points')} aria-valuemin={0} aria-valuemax={points.dailyLimit || 1} aria-valuenow={Math.min(points.dailyLimit || 1, Math.max(0, points.dailyRemaining))} aria-valuetext={points.dailyRemaining + " / " + points.dailyLimit + " pts"}>
        <span style={{ width: fraction * 100 + '%' }} />
      </div>
      {refill && <p className="profile-points-refill"><Clock size={14} aria-hidden="true" />{tr('Refills in {time}', { time: refill })}</p>}
    </> : <p className="profile-points-expired">{tr('Your free access has ended.')}</p>}
  </div>;
}

export function ChatPointsBalance({ access, elapsedMs }: { access: UserAccessDTO; elapsedMs: number }) {
  const id = useId();
  const details = useRef<HTMLDetailsElement>(null);
  const points = access.points!;
  const expired = access.status === 'EXPIRED';
  const refill = pointsRefillTimeLeft(points.resetsAt, access.serverNow, elapsedMs);
  return <details className="chat-points-balance" ref={details}
    onKeyDown={event => { if (event.key === 'Escape' && details.current?.open) { details.current.open = false; details.current.querySelector('summary')?.focus(); } }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false; }}>
    <summary aria-label={tr('Points details')} aria-controls={id}>{expired ? points.extraRemaining : points.remaining} pts</summary>
    <div id={id} className="chat-points-popover">
      <strong>{pointsTierName(points.tier)}</strong>
      {expired ? <p>{tr('Access ended')}</p> : <>
        <p>{tr('Daily Points')}: {points.dailyRemaining}/{points.dailyLimit} pts</p>
        {refill && <p>{tr('Refills in {time}', { time: refill })}</p>}
      </>}
    </div>
  </details>;
}
