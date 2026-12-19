import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_AGE_SCOPE, appAgeState, attestAppAge, eligibleAppAge } from '../src/app-age-store.js';
import { channelHasImportConsent } from '../src/smart-import-consent.js';

const now = new Date();
const channel = { id: 'channel', creatorId: 'creator', telegramChatId: '-1', connectedAt: now, status: 'CONNECTED' };
function store(initial: any[] = []) {
  const rows = [...initial];
  const db: any = {
    rows, $queryRaw: async () => {}, $transaction: async (fn: any) => fn(db),
    gpointAgeAssurance: {
      findMany: async ({ where }: any) => rows.filter(r => r.userId === where.userId && where.sourceTenantId.in.includes(r.sourceTenantId)).sort((a,b) => b.version-a.version),
      findFirst: async () => [...rows].sort((a,b) => b.version-a.version)[0] ?? null,
      create: async ({ data }: any) => { rows.push(data); return data; },
    },
  };
  return db;
}
test('entry requires explicit 18+ once and persists across sessions', async () => {
  const db = store();
  assert.equal((await appAgeState(db, 'user', {})).required, true);
  await assert.rejects(attestAppAge(db, 'user', false));
  assert.equal((await attestAppAge(db, 'user', true)).eligible, true);
  assert.equal((await attestAppAge(db, 'user', true)).eligible, true);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].sourceTenantId, APP_AGE_SCOPE);
  assert.equal((await appAgeState(db, 'another', {})).required, true);
});
test('rejection, minor, expiration and future assertions cannot grant access', async () => {
  for (const change of [{ ageBand: 'minor' }, { status: 'rejected' }, { expiresAt: new Date(0) }]) {
    const db = store([{ userId: 'user', sourceTenantId: APP_AGE_SCOPE, ageBand: 'adult', status: 'self_attested', method: 'self_attested', assertedAt: now, version: 1, ...change }]);
    assert.equal((await attestAppAge(db, 'user', true)).eligible, false);
    assert.equal(db.rows.length, 1);
  }
  assert.equal(eligibleAppAge({ sourceTenantId: APP_AGE_SCOPE, ageBand: 'adult', status: 'self_attested', method: 'self_attested', assertedAt: new Date(Date.now()+60000) }), false);
});
