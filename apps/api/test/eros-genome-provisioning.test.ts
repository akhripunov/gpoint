import assert from 'node:assert/strict';
import test from 'node:test';
import { erosGenomeCardFor, erosGenomeIdentityFor } from '../src/eros-adapter.js';
import { enqueueErosGenomeProvisioning, erosGenomeNameNeedsSync, runErosGenomeProvisioningOnce } from '../src/eros-genome-provisioning.js';

function fakeDb(options: { savedGenomeId?: string | null; failSaveOnce?: boolean; personaGenomeJson?: string; isTestPersona?: boolean; creatorDisplayName?: string } = {}) {
  let attempts = 0;
  let failSave = options.failSaveOnce ?? false;
  const calls: string[] = [];
  const persistedCards: string[] = [];
  const db: any = {
    creatorProfile: { async findUnique() { return { erosGenomeId: options.savedGenomeId ?? null }; } },
    erosGenomeProvisioningJob: {
      async upsert(args: any) { calls.push(`enqueue:${args.create.genomeId}`); return args.create; },
      async updateMany(args: any) { calls.push(`retry:${args.data.lastErrorCode}`); return { count: 1 }; },
      async deleteMany() { calls.push('delete-job'); return { count: 1 }; },
    },
    creator: { async findUnique() { return { displayName: options.creatorDisplayName ?? 'Synthetic Creator', profile: { erosGenomeId: options.savedGenomeId ?? null, personaGenomeJson: options.personaGenomeJson ?? null, isTestPersona: options.isTestPersona ?? false }, telegramChannel: { status: options.isTestPersona ? null : 'CONNECTED' } }; } },
    async $queryRawUnsafe(_sql: string, leaseToken: string) {
      if (attempts >= 2) return [];
      attempts += 1;
      return [{ creatorId: 'creator_cuid_1', genomeId: erosGenomeIdentityFor('creator_cuid_1'), syncRequested: Boolean(options.savedGenomeId), attempts: attempts - 1, generation: 1, leaseToken }];
    },
    async $transaction(callback: (tx: any) => Promise<void>) {
      return callback({
        creatorProfile: { async updateMany(args: any) {
          calls.push(`save:${args.data.erosGenomeId}`);
          if (args.data.personaGenomeJson) persistedCards.push(args.data.personaGenomeJson);
          if (failSave) { failSave = false; throw new Error('simulated_database_write_failure'); }
          return { count: 1 };
        } },
        erosGenomeProvisioningJob: { async deleteMany() { calls.push('delete-job'); return { count: 1 }; } },
      });
    },
  };
  return { db, calls, persistedCards };
}

test('verified Creator provisioning enqueues a stable genome UUID and persists only after exact Eros confirmation', async () => {
  const { db, calls } = fakeDb();
  let apiCalls = 0;
  const client = { async createGenome(id: string, card: unknown) { apiCalls += 1; assert.equal(id, erosGenomeIdentityFor('creator_cuid_1')); assert.deepEqual(card, erosGenomeCardFor('Synthetic Creator')); return id; } };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1');
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.equal(apiCalls, 1);
  assert.deepEqual(calls, [`enqueue:${erosGenomeIdentityFor('creator_cuid_1')}`, `save:${erosGenomeIdentityFor('creator_cuid_1')}`, 'delete-job']);
});

test('provisioning sends the saved native Persona Genome to stock Eros unchanged', async () => {
  const card = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Mira', system_prompt: 'A precise, gentle architect.', tip_personality: null, art_metadata: { backstory: 'Raised near the coast.', speech_style: 'Measured and wry.', topics: ['architecture'], quirks: ['Keeps ticket stubs'], employed: 'full_time', setting: 'modern' } } };
  const { db } = fakeDb({ personaGenomeJson: JSON.stringify(card), isTestPersona: true });
  let delivered: unknown;
  const client = { async createGenome(_id: string, value: unknown) { delivered = value; return erosGenomeIdentityFor('creator_cuid_1'); } };
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual(delivered, card);
});

test('connected Telegram name replaces only data.name and is saved after Eros confirms the same Genome', async () => {
  const genomeId = erosGenomeIdentityFor('creator_cuid_1');
  const savedCard = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Old Channel Name', system_prompt: 'Keep my established voice.', tip_personality: 'dry, kind', art_metadata: { backstory: 'An architect from the coast.', voice: 'measured' } } };
  const expectedCard = { ...savedCard, data: { ...savedCard.data, name: 'Anna' } };
  const { db, persistedCards } = fakeDb({ savedGenomeId: genomeId, personaGenomeJson: JSON.stringify(savedCard), creatorDisplayName: 'Anna' });
  const calls: string[] = [];
  const client = {
    async createGenome(id: string) { calls.push(`create:${id}`); return id; },
    async updateGenome(id: string, value: unknown) { calls.push(`update:${id}`); assert.deepEqual(value, expectedCard); return id; },
  };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true);
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual(calls, [`update:${genomeId}`]);
  assert.deepEqual(JSON.parse(persistedCards[0]), expectedCard);
});

test('first connected Telegram provisioning uses Creator name and persists the exact created card', async () => {
  const { db, persistedCards } = fakeDb({ creatorDisplayName: 'Anna' });
  let createdCard: unknown;
  const client = { async createGenome(_id: string, card: unknown) { createdCard = card; return erosGenomeIdentityFor('creator_cuid_1'); } };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1');
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.equal((createdCard as any).data.name, 'Anna');
  assert.deepEqual(JSON.parse(persistedCards[0]), createdCard);
});

test('name reconciliation is idempotent and detects legacy Genome drift', () => {
  const card = erosGenomeCardFor('Anna');
  assert.equal(erosGenomeNameNeedsSync(JSON.stringify(card), 'Anna'), false);
  assert.equal(erosGenomeNameNeedsSync(JSON.stringify(card), 'Anna Updated'), true);
  assert.equal(erosGenomeNameNeedsSync(null, 'Anna'), true);
});

test('a temporary Eros update failure keeps the same name-sync job and Genome identity for retry', async () => {
  const genomeId = erosGenomeIdentityFor('creator_cuid_1');
  const staleCard = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Before', system_prompt: 'Keep this prompt.', tip_personality: 'wry', art_metadata: { marker: 'preserve' } } };
  const expectedCard = { ...staleCard, data: { ...staleCard.data, name: 'After' } };
  const { db, persistedCards, calls: dbCalls } = fakeDb({ savedGenomeId: genomeId, personaGenomeJson: JSON.stringify(staleCard), creatorDisplayName: 'After' });
  let updates = 0;
  const client = {
    async createGenome(id: string) { assert.fail(`must not create a replacement genome: ${id}`); },
    async updateGenome(id: string, value: unknown) {
      assert.equal(id, genomeId);
      assert.deepEqual(value, expectedCard);
      updates += 1;
      if (updates === 1) throw new Error('temporary Eros outage');
      return id;
    },
  };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true);
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'RETRY');
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.equal(updates, 2);
  assert.deepEqual(JSON.parse(persistedCards.at(-1)!), expectedCard);
  assert.ok(dbCalls.includes('retry:provisioning_failed'));
});

test('editing an existing Persona Genome updates its stable Eros ID without creating a second character', async () => {
  const genomeId = erosGenomeIdentityFor('creator_cuid_1');
  const card = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Mira Updated', system_prompt: 'Existing authored prompt.', tip_personality: 'Thoughtful.', art_metadata: { backstory: 'Updated confirmed biography.' } } };
  const { db } = fakeDb({ savedGenomeId: genomeId, personaGenomeJson: JSON.stringify(card), isTestPersona: true });
  const calls: string[] = [];
  const client = {
    async createGenome(id: string) { calls.push(`create:${id}`); return id; },
    async updateGenome(id: string, value: unknown) { calls.push(`update:${id}`); assert.deepEqual(value, card); return id; },
  };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true);
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual(calls, [`update:${genomeId}`]);
});

test('isolated test personas can provision a genome without a public Telegram channel', async () => {
  const { db } = fakeDb({ isTestPersona: true });
  const client = { async createGenome(id: string) { return id; } };
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
});

test('lost persistence after Eros creation retries the same UUID and recovers idempotently', async () => {
  const { db, calls } = fakeDb({ failSaveOnce: true });
  const created = new Set<string>();
  const client = { async createGenome(id: string) { created.add(id); return id; } };
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'RETRY');
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual([...created], [erosGenomeIdentityFor('creator_cuid_1')]);
  assert.equal(calls.filter((call) => call.startsWith('save:')).length, 2);
  assert.ok(calls.includes('retry:provisioning_failed'));
});

test('profile changes request a durable genome sync only for a connected Creator with a managed genome', async () => {
  const { db, calls } = fakeDb();
  let syncRequested = false;
    db.erosGenomeProvisioningJob.upsert = async (args: any) => { syncRequested = args.update.syncRequested === true; calls.push(`enqueue:${args.create.genomeId}`); };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true);
  assert.equal(syncRequested, true);
  assert.deepEqual(calls, [`enqueue:${erosGenomeIdentityFor('creator_cuid_1')}`]);
});

test('recovery scans do not reset an existing job retry schedule', async () => {
  const { db } = fakeDb();
  let update: unknown;
  db.erosGenomeProvisioningJob.upsert = async (args: any) => { update = args.update; };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1');
  assert.deepEqual(update, {});
});

test('a newer request arriving during Eros API work remains queued for another pass', async () => {
  const { db, calls } = fakeDb();
  let generation = 1;
  db.erosGenomeProvisioningJob.upsert = async () => { generation += 1; };
  db.$queryRawUnsafe = async (_sql: string, leaseToken: string) => [{
    creatorId: 'creator_cuid_1', genomeId: erosGenomeIdentityFor('creator_cuid_1'),
    syncRequested: false, attempts: 0, generation: 1, leaseToken,
  }];
  db.$transaction = async (callback: (tx: any) => Promise<boolean>) => callback({
    creatorProfile: { async updateMany() { calls.push('save-mapping'); return { count: 1 }; } },
    erosGenomeProvisioningJob: {
      async deleteMany(args: any) { return { count: args.where.generation === generation ? 1 : 0 }; },
      async updateMany(args: any) { calls.push(`release:${args.where.leaseToken}`); return { count: 1 }; },
    },
  });
  const client = { async createGenome() { await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true); return erosGenomeIdentityFor('creator_cuid_1'); } };
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'RETRY');
  assert.ok(calls.some((call) => call.startsWith('release:')));
  assert.ok(calls.includes('save-mapping'));
});

test('Eros calls happen before the short persistence transaction begins', async () => {
  const { db } = fakeDb();
  const order: string[] = [];
  db.$transaction = async (callback: (tx: any) => Promise<void>) => {
    order.push('db_transaction_start');
    return callback({
      creatorProfile: { async updateMany() { order.push('mapping_saved'); return { count: 1 }; } },
      erosGenomeProvisioningJob: { async deleteMany() { order.push('job_deleted'); return { count: 1 }; } },
    });
  };
  const client = { async createGenome() { order.push('eros_api_call'); return erosGenomeIdentityFor('creator_cuid_1'); } };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1');
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual(order, ['eros_api_call', 'db_transaction_start', 'mapping_saved', 'job_deleted']);
});
