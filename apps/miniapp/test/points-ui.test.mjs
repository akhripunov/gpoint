import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProfilePointsSummary, ChatPointsBalance, pointsTimeLeft, pointsRefillTimeLeft } from '../src/points-ui.tsx';

const access = {
  status: 'FREE_TRIAL', enforcementEnabled: true, serverNow: '2026-12-25T12:00:00Z',
  expiresAt: '2026-12-28T12:00:00Z',
  points: { tier: 'free', dailyLimit: 50, dailyRemaining: 25, extraRemaining: 4, remaining: 29, resetsAt: '2026-12-26T00:00:00Z' },
};
const render = (component, data) => renderToStaticMarkup(createElement(component, { access: data, elapsedMs: 0 }));

test('active profile shows combined balance, daily progress and refill', () => {
  const html = render(ProfilePointsSummary, access);
  assert.match(html, /29 <span>pts<\/span>/);
  assert.match(html, /1 Point = 1 message/);
  assert.match(html, /aria-valuenow="25"/);
  assert.match(html, /width:50%/);
  assert.match(html, /Refills in 12h/);
  assert.doesNotMatch(html, /Additional Points/);
});

test('expired access never promises a daily balance or refill, preserving extras', () => {
  const expired = { ...access, status: 'EXPIRED', expiresAt: null };
  for (const component of [ProfilePointsSummary, ChatPointsBalance]) {
    const html = render(component, expired);
    assert.match(html, /Access ended/);
    assert.doesNotMatch(html, /Additional Points/);
    assert.doesNotMatch(html, /Refills in|25\/50|aria-valuenow|1 Point = 1 message/);
  }
  assert.match(render(ProfilePointsSummary, expired), /4 <span>pts<\/span>/);
  assert.match(render(ChatPointsBalance, expired), /4 pts<\/summary>/);
});

test('chat uses a compact accessible disclosure for each paid tier', () => {
  for (const tier of ['plus', 'premium']) {
    const html = render(ChatPointsBalance, { ...access, status: 'SUBSCRIPTION_ACTIVE', points: { ...access.points, tier } });
    assert.match(html, /<details/);
    assert.match(html, /aria-label="Points details"/);
    assert.match(html, /29 pts<\/summary>/);
    assert.doesNotMatch(html, /Additional Points|4 pts/);
    assert.match(html, tier === 'plus' ? /Plus/ : /Premium/);
  }
});

test('time labels handle invalid, elapsed and sub-hour timestamps', () => {
  assert.equal(pointsTimeLeft('invalid', access.serverNow, 0), null);
  assert.equal(pointsTimeLeft('2026-12-25T12:30:00Z', access.serverNow, 0), '30m');
  assert.equal(pointsTimeLeft('2026-12-25T12:00:00Z', access.serverNow, 1000), '0m');
});

test('an exhausted daily allowance has an empty bar with extras in the balance', () => {
  const html = render(ProfilePointsSummary, { ...access, points: { ...access.points, dailyRemaining: 0, remaining: 4 } });
  assert.match(html, /4 <span>pts<\/span>/);
  assert.match(html, /aria-valuenow="0"/);
  assert.match(html, /width:0%/);
  assert.match(html, /Refills in 12h/);
  assert.doesNotMatch(html, /Additional Points/);
});

test('paid profile shows the remaining days and refill counts down hourly', () => {
  const paid = { ...access, status: 'SUBSCRIPTION_ACTIVE', expiresAt: '2027-01-24T12:00:00Z',
    points: { ...access.points, tier: 'plus', resetsAt: '2026-12-26T00:00:00Z' } };
  const renderAt = elapsedMs => renderToStaticMarkup(createElement(ProfilePointsSummary, { access: paid, elapsedMs }));
  assert.match(renderAt(0), /30d left/);
  assert.match(renderAt(86400000), /29d left/);
  assert.match(renderAt(0), /Refills in 12h/);
  assert.match(renderAt(3600000), /Refills in 11h/);
  assert.equal(pointsRefillTimeLeft('2026-12-26T00:00:00Z', '2026-12-25T00:00:00Z', 0), '24h');
  assert.equal(pointsRefillTimeLeft('2026-12-26T00:00:00Z', '2026-12-25T23:30:00Z', 0), '30m');
  assert.equal(pointsRefillTimeLeft('invalid', access.serverNow, 0), null);
});
