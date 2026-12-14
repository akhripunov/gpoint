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
        erosGenomeProvisioningJob: {
          async updateMany() { return { count: 1 }; },
          async deleteMany() { calls.push('delete-job'); return { count: 1 }; },
        },
      });
    },
  };
  return { db, calls, persistedCards };
}

function racingProfileDb(initialCard: unknown) {
  const genomeId = erosGenomeIdentityFor('creator_cuid_1');
  const calls: unknown[] = [];
  let personaGenomeJson: string | null = JSON.stringify(initialCard);
  let generation = 1;
  let leaseToken: string | null = null;
  let jobExists = true;
  const db: any = {
    creatorProfile: { async findUnique() { return { erosGenomeId: genomeId }; } },
    erosGenomeProvisioningJob: {
      async upsert(args: any) {
        calls.push(['upsert', args]);
        jobExists = true;
        if (args.update.generation?.increment) generation += args.update.generation.increment;
      },
      async updateMany(args: any) {
        calls.push(['job-update', args]);
        if (args.where.leaseToken !== undefined && args.where.leaseToken !== leaseToken) return { count: 0 };
        if (args.where.generation !== undefined && args.where.generation !== generation) return { count: 0 };
        if (args.data.leaseToken === null) leaseToken = null;
        if (args.data.generation?.increment) generation += args.data.generation.increment;
        return { count: 1 };
      },
      async deleteMany(args: any) {
        calls.push(['job-delete', args]);
        if (!jobExists || args.where.leaseToken !== leaseToken || args.where.generation !== generation) return { count: 0 };
        jobExists = false;
        leaseToken = null;
        return { count: 1 };
      },
    },
    creator: { async findUnique() { return { displayName: 'Anna', profile: { erosGenomeId: genomeId, personaGenomeJson, isTestPersona: false }, telegramChannel: { status: 'CONNECTED' } }; } },
    async $queryRawUnsafe(_sql: string, token: string) {
      if (!jobExists || leaseToken) return [];
      leaseToken = token;
      return [{ creatorId: 'creator_cuid_1', genomeId, syncRequested: true, attempts: 0, generation, leaseToken }];
    },
    async $transaction(callback: (tx: any) => Promise<unknown>) {
      return callback({
        creatorProfile: { async updateMany(args: any) {
          calls.push(['profile-update', args]);
          if ('personaGenomeJson' in args.where && args.where.personaGenomeJson !== personaGenomeJson) return { count: 0 };
          if (args.where.erosGenomeId !== undefined && args.where.erosGenomeId !== genomeId) return { count: 0 };
          personaGenomeJson = args.data.personaGenomeJson;
          return { count: 1 };
        } },
        erosGenomeProvisioningJob: db.erosGenomeProvisioningJob,
      });
    },
  };
  return {
    db, calls, genomeId,
    get personaGenomeJson() { return personaGenomeJson; },
    set personaGenomeJson(value: string | null) { personaGenomeJson = value; },
  };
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

test('v1.7.3 updates the same existing Genome UUID with native fields unchanged', async () => {
  const genomeId = erosGenomeIdentityFor('creator_cuid_1');
  const card = { ...erosGenomeCardFor('Anna'), data: { ...erosGenomeCardFor('Anna').data, art_metadata: { empathy: false, avoidant: false, setting: ['wizard_school', 'ancient'], cooking: true, music_taste: 'Jazz', fighting: 'dislike', camping: 'love', lucky: false, water: 'love', extension: { preserve: true } } } };
  const { db, persistedCards } = fakeDb({ savedGenomeId: genomeId, personaGenomeJson: JSON.stringify(card), creatorDisplayName: 'Anna' });
  const calls: string[] = [];
  const client = {
    async createGenome(id: string) { calls.push('unexpected-create:' + id); return id; },
    async updateGenome(id: string, value: unknown) { calls.push(id); assert.deepEqual(value, card); return id; },
  };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true);
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual(calls, [genomeId]);
  assert.deepEqual(JSON.parse(persistedCards[0]), card);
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

test('a stale name-sync job cannot overwrite newer persona settings and the next generation applies them', async () => {
  const original = { spec: 'eros-character', spec_version: '1.1', data: { name: 'Before', system_prompt: 'Original voice.', tip_personality: 'wry', art_metadata: { marker: 'preserve' } } };
  const editedDuringSync = { ...original, data: { ...original.data, system_prompt: 'New owner-authored voice.' } };
  const db = racingProfileDb(original);
  const sentCards: unknown[] = [];
  let firstCall = true;
  const client = {
    async createGenome(id: string) { assert.fail(`must not create a replacement genome: ${id}`); },
    async updateGenome(id: string, card: unknown) {
      assert.equal(id, db.genomeId);
      sentCards.push(card);
      if (firstCall) {
        firstCall = false;
        db.personaGenomeJson = JSON.stringify(editedDuringSync);
      }
      return id;
    },
  };

  await enqueueErosGenomeProvisioning(db.db, 'creator_cuid_1', true);
  assert.equal(await runErosGenomeProvisioningOnce(db.db, client as any), 'RETRY');
  assert.deepEqual(JSON.parse(db.personaGenomeJson!), editedDuringSync);
  assert.equal(await runErosGenomeProvisioningOnce(db.db, client as any), 'READY');
  assert.deepEqual((sentCards[1] as any).data, { ...editedDuringSync.data, name: 'Anna' });
  assert.deepEqual(JSON.parse(db.personaGenomeJson!), { ...editedDuringSync, data: { ...editedDuringSync.data, name: 'Anna' } });
});

test('an existing Genome without a local card is never replaced with a default identity during name sync', async () => {
  const genomeId = erosGenomeIdentityFor('creator_cuid_1');
  const { db, calls } = fakeDb({ savedGenomeId: genomeId, creatorDisplayName: 'Anna' });
  let updates = 0;
  const client = { async updateGenome() { updates += 1; return genomeId; } };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true);
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'RETRY');
  assert.equal(updates, 0);
  assert.ok(calls.includes('retry:eros_genome_card_missing'));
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
      async updateMany(args: any) {
        if (args.where.generation !== undefined && args.where.generation !== generation) return { count: 0 };
        calls.push(`release:${args.where.leaseToken}`);
        return { count: 1 };
      },
    },
  });
  const client = { async createGenome() { await enqueueErosGenomeProvisioning(db, 'creator_cuid_1', true); return erosGenomeIdentityFor('creator_cuid_1'); } };
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'RETRY');
  assert.ok(calls.some((call) => call.startsWith('release:')));
  assert.equal(calls.includes('save-mapping'), false);
});

test('Eros calls happen before the short persistence transaction begins', async () => {
  const { db } = fakeDb();
  const order: string[] = [];
  db.$transaction = async (callback: (tx: any) => Promise<void>) => {
    order.push('db_transaction_start');
    return callback({
      creatorProfile: { async updateMany() { order.push('mapping_saved'); return { count: 1 }; } },
      erosGenomeProvisioningJob: {
        async updateMany() { return { count: 1 }; },
        async deleteMany() { order.push('job_deleted'); return { count: 1 }; },
      },
    });
  };
  const client = { async createGenome() { order.push('eros_api_call'); return erosGenomeIdentityFor('creator_cuid_1'); } };
  await enqueueErosGenomeProvisioning(db, 'creator_cuid_1');
  assert.equal(await runErosGenomeProvisioningOnce(db, client as any), 'READY');
  assert.deepEqual(order, ['eros_api_call', 'db_transaction_start', 'mapping_saved', 'job_deleted']);
});


test('legacy recovery imports exact original card and queues sync without changing Genome ID or personality', async () => {
  const { restoreLegacyErosGenomeCard } = await import('../src/eros-genome-recovery.js');
  const creatorId = 'creator_cuid_1';
  const genomeId = erosGenomeIdentityFor(creatorId);
  const card = { ...erosGenomeCardFor('Models Hub'), data: { ...erosGenomeCardFor('Models Hub').data, tip_personality: 'preserve', art_metadata: { marker: ['unchanged'] } } };
  const profile = { erosGenomeId: genomeId, personaGenomeJson: null as string | null, isTestPersona: false };
  let queued = 0;
  let writes = 0;
  const tx = {
    creator: { async findUnique() { return { displayName: 'Kristina', profile, telegramChannel: { status: 'CONNECTED', title: 'Kristina' } }; } },
    creatorProfile: {
      async findUnique() { return profile; },
      async updateMany(args: any) { assert.equal(args.where.erosGenomeId, genomeId); assert.equal(args.where.personaGenomeJson, null);
        assert.equal(args.where.isTestPersona, false); assert.deepEqual(Object.keys(args.data), ['personaGenomeJson']);
        profile.personaGenomeJson = args.data.personaGenomeJson; writes++; return { count: 1 }; },
    },
    erosGenomeProvisioningJob: { async upsert(args: any) { assert.equal(args.create.genomeId, genomeId); assert.equal(args.create.syncRequested, true); queued++; } },
  };
  const db = { $transaction: async (fn: any) => fn(tx) } as any;
  const input = { creatorId, genomeId, expectedTitle: 'Kristina', card };
  assert.equal(await restoreLegacyErosGenomeCard(db, input), 'RECOVERY_QUEUED');
  assert.deepEqual(JSON.parse(profile.personaGenomeJson!), card);
  assert.equal(await restoreLegacyErosGenomeCard(db, input), 'ALREADY_RECOVERED');
  assert.equal(writes, 1);
  assert.equal(queued, 1);
  await assert.rejects(restoreLegacyErosGenomeCard(db, { ...input, expectedTitle: 'Other' }), /recovery_target_changed/);
  profile.isTestPersona = true;
  await assert.rejects(restoreLegacyErosGenomeCard(db, input), /recovery_target_changed/);
  assert.equal(writes, 1);
});

test('legacy recovery cannot overwrite a concurrently restored card or mismatched identity', async () => {
  const { restoreLegacyErosGenomeCard } = await import('../src/eros-genome-recovery.js');
  const creatorId = 'creator_cuid_1';
  const genomeId = erosGenomeIdentityFor(creatorId);
  const card = erosGenomeCardFor('Original');
  const profile = { erosGenomeId: genomeId, personaGenomeJson: null as string | null, isTestPersona: false };
  let queued = 0;
  const db = { $transaction: async (fn: any) => fn({
    creator: { async findUnique() { return { displayName: 'Current', profile, telegramChannel: { status: 'CONNECTED', title: 'Current' } }; } },
    creatorProfile: { async updateMany() { return { count: 0 }; } },
    erosGenomeProvisioningJob: { async upsert() { queued++; } },
  }) } as any;
  const input = { creatorId, genomeId, expectedTitle: 'Current', card };
  await assert.rejects(restoreLegacyErosGenomeCard(db, input), /recovery_target_changed/);
  await assert.rejects(restoreLegacyErosGenomeCard(db, { ...input, genomeId: erosGenomeIdentityFor('creator_cuid_2') }), /recovery_identity_invalid/);
  profile.personaGenomeJson = JSON.stringify(erosGenomeCardFor('Different authored character'));
  await assert.rejects(restoreLegacyErosGenomeCard(db, input), /recovery_existing_card_conflict/);
  await assert.rejects(restoreLegacyErosGenomeCard(db, { ...input, card: { ...card, data: { ...card.data, name: ' Original ' } } }), /recovery_card_not_exact/);
  assert.equal(queued, 0);
});
