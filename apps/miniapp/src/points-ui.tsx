import { getLanguage, tr } from './i18n';
import type { PointsDTO } from './api/client';

export function PointsStatus({ points, serverNow, elapsedMs }: { points: PointsDTO; serverNow: string; elapsedMs: number }) {
  const minutes = Math.max(0, Math.ceil((Date.parse(points.resetsAt) - Date.parse(serverNow) - elapsedMs) / 60000));
  const reset = new Intl.RelativeTimeFormat(getLanguage(), { numeric: 'always' });
  const hours = Math.floor(minutes / 60);
  const time = hours ? reset.format(hours, 'hour') : reset.format(minutes, 'minute');
  return <div className="points-status" role="status">
    <p>{tr('Points')}: {points.remaining} pts · {points.tier === 'premium' ? 'Premium' : points.tier === 'plus' ? 'Plus' : 'Free'}</p>
    <p>{tr('Daily Points')}: {points.dailyRemaining}/{points.dailyLimit} pts</p>
    {points.extraRemaining > 0 && <p>{tr('Additional Points')}: {points.extraRemaining} pts</p>}
    <p>{tr('Daily limit resets')}: {time}</p>
  </div>;
}
