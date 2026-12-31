import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { channelSlug } from '../../apps/api/src/telegram-channel-slug.ts';
import {
  validateDockerEndpoint,
  validateErosImageInspection,
} from './local-test-policy.mjs';
import { readProviderContextEvidence } from './provider-context-check.mjs';

const directory = new URL('.', import.meta.url);


test('local E2E fixture contains no AGATA API shim or legacy credentials', () => {
  const entrypoint = readFileSync(new URL('local-test-api-entrypoint.mjs', directory), 'utf8');
  const compose = readFileSync(new URL('compose.local-test.yml', directory), 'utf8');
  assert.doesNotMatch(entrypoint, /agata|AGATA|18080/);
  assert.doesNotMatch(compose, /AGATA_(?:TENANT_ID|ENABLED|SERVICE_URL|INTERNAL_API_TOKEN)|EROS_TEST_AGATA_TOKEN/);
});

test('local E2E topology has API, Eros, Worker and isolated PostgreSQL', () => {
  const compose = readFileSync(new URL('compose.local-test.yml', directory), 'utf8');
  assert.match(compose, /gpoint-api:/);
  assert.match(compose, /gpoint-worker:/);
  assert.match(compose, /profiles:\s*\[test\]/);
  assert.match(compose, /eros:/);
  assert.match(compose, /postgres:/);
  assert.match(compose, /DATABASE_URL:[^\n]*@postgres:5432\/gpoint_test\?schema=public/);
  assert.doesNotMatch(compose, /EROS_ADAPTER_DATABASE_URL/);
  assert.match(compose, /eros-migrate:[\s\S]*?postgres:5432\/eros_test/);
  assert.match(compose, /eros:[\s\S]*?postgres:5432\/eros_test/);
  assert.match(compose, /test-personas:\/etc\/eros-engine\/test-personas:ro/);
  assert.match(compose, /internal:\s*true/);
  assert.match(compose, /network_mode:\s*service:gpoint-api/);
  assert.match(compose, /gpoint-worker:[\s\S]*?profiles:\s*\[worker\]/);
  assert.match(compose, /read_only:\s*true/);
  assert.doesNotMatch(compose, /ports:|host\.docker\.internal|external:\s*true/i);
});

test('synthetic E2E loads Prisma from the API workspace package', () => {
  const runner = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  assert.match(runner, /createRequire\(new URL\('\.\.\/\.\.\/apps\/api\/package\.json', import\.meta\.url\)\)/);
  assert.match(runner, /requireApi\('@prisma\/client'\)/);
});

test('synthetic E2E reports only safe durable provisioning retry diagnostics', () => {
  const runner = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  assert.match(runner, /LOCAL_E2E_GENOME_PROVISIONING_FAILURE=code:/);
  assert.match(runner, /select: \{ attempts: true, lastErrorCode: true \}/);
  assert.match(runner, /LOCAL_E2E_GENOME_WRITE_RESPONSE=status:\$\{response\.status\} code:\$\{code\}/);
  assert.match(runner, /typeof body\.code === 'string'/);
  assert.doesNotMatch(runner, /GENOME_WRITE_SECRET.*console\.(?:log|error)/);
});

test('synthetic E2E signs Telegram initData with its disposable bot token', () => {
  const runner = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  assert.match(runner, /createHmac\('sha256', 'WebAppData'\)/);
  assert.match(runner, /params\.set\('hash', createHmac\('sha256', secret\)/);
  assert.doesNotMatch(runner, /initData: 'synthetic local E2E'/);
});

test('post-restart history E2E restores the persisted Creator mapping in its new process', () => {
  const runner = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  assert.match(runner, /if \(process\.argv\.includes\('--history-only'\)\) \{\s*await loadSyntheticCreatorMapping\(\);\s*const token = await authenticate\(\);/);
});

test('only the disposable Eros migrator receives database CREATE privilege', () => {
  const init = readFileSync(new URL('local-test-init.sql', directory), 'utf8');
  const erosInit = init.split('\\connect gpoint_test')[0];
  assert.match(init, /GRANT CONNECT, CREATE ON DATABASE eros_test TO eros_migrator;/);
  assert.match(init, /GRANT USAGE, CREATE ON SCHEMA public TO eros_migrator;/);
  assert.match(init, /CREATE DATABASE gpoint_test OWNER eros_test_admin;/);
  assert.match(init, /CREATE ROLE eros_migrator LOGIN[\s\S]*?NOSUPERUSER NOCREATEDB NOBYPASSRLS;/);
  assert.match(init, /CREATE ROLE eros_runtime LOGIN[^;]*NOSUPERUSER NOCREATEDB BYPASSRLS;/);
  assert.match(init, /CREATE ROLE eros_runtime_nobypass LOGIN[^;]*NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;/);
  assert.doesNotMatch(erosInit, /CREATE SCHEMA engine/);
  assert.doesNotMatch(erosInit, /ALTER DEFAULT PRIVILEGES FOR ROLE eros_migrator IN SCHEMA engine/);
  assert.doesNotMatch(init, /GRANT [^;]* ON DATABASE eros_test TO (?!eros_migrator\b)[a-z_]+;/);
});

test('stock Eros migration creates engine schema before test runtime grants', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  const postgres = runner.indexOf('compose up -d --wait --wait-timeout 240 --no-build postgres');
  const migration = runner.indexOf('compose up -d --no-deps --no-build eros-migrate');
  const wait = runner.indexOf('migrator_status=$(docker_local wait "$migrator_container")');
  const grants = runner.indexOf('GRANT USAGE ON SCHEMA engine TO eros_runtime, eros_runtime_nobypass;');
  const stack = runner.indexOf('compose up -d --wait --wait-timeout 240', grants + 1);
  assert.ok(postgres >= 0 && postgres < migration && migration < wait && wait < grants && grants < stack,
    'wait for stock migration exit before grants and remaining services');
  assert.match(runner, /ALTER DEFAULT PRIVILEGES FOR ROLE eros_migrator IN SCHEMA engine GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO eros_runtime_nobypass;/);
  assert.match(runner, /\[ "\$migrator_status" = 0 \]/);
});

test('GPoint test API has no connection or data grants to the Eros database', () => {
  const init = readFileSync(new URL('local-test-init.sql', directory), 'utf8');
  const erosInit = init.split('\\connect gpoint_test')[0];
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.doesNotMatch(erosInit, /GRANT [^;]* ON SCHEMA engine TO [^;]*gpoint_api_test/);
  assert.match(erosInit, /REVOKE CONNECT ON DATABASE eros_test FROM PUBLIC/);
  assert.doesNotMatch(erosInit, /(?:GRANT|ALTER DEFAULT PRIVILEGES)[^;]*TO gpoint_worker_test/);
  assert.doesNotMatch(erosInit, /ALTER DEFAULT PRIVILEGES[^;]*TO gpoint_api_test/);
  assert.doesNotMatch(erosInit, /GRANT [^;]* ON ALL TABLES IN SCHEMA [^;]* TO gpoint_api_test/);
  assert.doesNotMatch(erosInit, /GRANT [^;]* ON ALL SEQUENCES IN SCHEMA [^;]* TO gpoint_api_test/);
  assert.doesNotMatch(readFileSync(new URL('compose.local-test.yml', directory), 'utf8'), /EROS_ADAPTER_DATABASE_URL/);
  assert.match(runner, /has_column_privilege\('gpoint_api_test', c\.oid, a\.attnum, p\.privilege\)/);
  assert.match(runner, /has_table_privilege\('gpoint_api_test', c\.oid, p\.privilege\)/);
  assert.match(runner, /has_sequence_privilege\('gpoint_api_test', c\.oid, p\.privilege\)/);
  assert.match(runner, /has_database_privilege\('gpoint_api_test', 'eros_test', 'CONNECT'\)/);
  assert.match(runner, /LOCAL_E2E_EROS_DB_API_ISOLATION=PASS api_role_connect=false schema_usage=false table_privileges=0 column_privileges=0 sequence_privileges=0/);
});

test('GPoint-owned read receipts preserve selected-message semantics and survive Eros restart', () => {
  const e2e = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  assert.match(e2e, /LOCAL_E2E_GPOINT_OWNED_READ_RECEIPTS=PASS/);
  assert.match(e2e, /foreignAck\.status, 404/);
  assert.match(e2e, /LOCAL_E2E_GPOINT_READ_RECEIPT_RESTART=PASS/);
  const schema = readFileSync(new URL('../../packages/db/prisma/schema.prisma', import.meta.url), 'utf8');
  const stateModel = schema.split('model ErosAssistantMessageState {')[1]?.split('\n}')[0] ?? '';
  assert.match(stateModel, /messageId String/);
  assert.match(stateModel, /readAt DateTime\?/);
  assert.doesNotMatch(stateModel, /content|text|memory|summary/i);
});

test('creator cleanup retains the GPoint-owned Eros relationship reference', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  const mappingCheck = runner.indexOf('mapping_rows=$(compose exec');
  const historyCheck = runner.indexOf('--history-only');
  assert.ok(historyCheck >= 0 && mappingCheck > historyCheck);
  assert.match(runner, /\\"creatorId\\" = '20000000-0000-4000-8000-000000000002'/);
  assert.match(runner, /ErosRelationshipMapping_creatorId_fkey/);
});

test('GPoint consent and Eros mapping foreign keys preserve ownership records', () => {
  const schema = readFileSync(new URL('../../packages/db/prisma/schema.prisma', directory), 'utf8');
  const migration = readFileSync(new URL('../../packages/db/prisma/migrations/20261020153000_eros_external_relationship_mapping/migration.sql', directory), 'utf8');
  const model = schema.match(/model ErosRelationshipMapping \{[\s\S]*?\n\}/)?.[0] ?? '';
  const consent = schema.match(/model GpointChatConsent \{[\s\S]*?\n\}/)?.[0] ?? '';
  const age = schema.match(/model GpointAgeAssurance \{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(model, /user User @relation\(fields: \[userId\], references: \[id\], onDelete: Restrict\)/);
  assert.match(model, /creator Creator @relation\(fields: \[creatorId\], references: \[id\], onDelete: Restrict\)/);
  assert.match(consent, /user User @relation\(fields: \[userId\], references: \[id\], onDelete: Restrict/);
  assert.match(age, /user User @relation\(fields: \[userId\], references: \[id\], onDelete: Restrict/);
  assert.match(migration, /ErosRelationshipMapping_userId_fkey[\s\S]*?ON DELETE RESTRICT/);
  assert.match(migration, /ErosRelationshipMapping_creatorId_fkey[\s\S]*?ON DELETE RESTRICT/);
  assert.doesNotMatch(migration, /ErosRelationshipMapping_(?:userId|creatorId)_fkey[^;]*ON DELETE CASCADE/);
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.match(runner, /LOCAL_E2E_GPOINT_MAPPING_OWNERSHIP=PASS/);
  assert.match(runner, /confdeltype = 'r'[\s\S]*ErosRelationshipMapping_userId_fkey[\s\S]*ErosRelationshipMapping_creatorId_fkey/);
  assert.match(runner, /SELECT count\(\*\) FROM \\"ErosRelationshipMapping\\" WHERE \\"userId\\"/);
  assert.doesNotMatch(runner, /DELETE FROM \\"(?:User|CreatorProfile|Creator)\\"/);
  assert.doesNotMatch(runner, /MAPPING_ERASURE_GUARD|blocked_without_stock_eros_erase/);
});

test('model config routes chat, embeddings and synthetic dreaming scan to the internal GPOINT bridge', () => {
  const config = readFileSync(new URL('test-model-config.toml', directory), 'utf8');
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  const compose = readFileSync(new URL('compose.local-test.yml', directory), 'utf8');
  assert.match(config, /fallback_temperature\s*=\s*1(?:\.0)?/);
  assert.match(config, /http:\/\/gpoint-api:3000\/eros-worker\/v1\/chat\/completions/);
  assert.match(config, /http:\/\/gpoint-api:3000\/eros-worker\/v1\/embeddings/);
  assert.match(compose, /GPOINT_API_KEY: \$\{EROS_TEST_GPOINT_API_KEY/);
  assert.doesNotMatch(config, /openrouter|openai\.com|anthropic\.com|gemini\.googleapis\.com/i);
  assert.match(config, /^\[tasks\.dreaming_scan\]/m);
  assert.match(config, /^\[tasks\.arc_rewrite\]/m);
  assert.doesNotMatch(config, /^\[tasks\.memory_extraction\]/m);
  assert.match(config, /filter_prompt\s*=\s*"""[\s\S]*SYNTHETIC_DREAMING_SCAN_RESULT/i);
  const dreaming = config.split(/^\[tasks\.dreaming_scan\][ \t]*$/m)[1]?.split(/^\[tasks\./m)[0] ?? '';
  assert.match(dreaming, /temperature\s*=\s*1\.0/);
  assert.match(compose, /DREAMING_TICK_SECS/);
  assert.match(compose, /DREAMING_IDLE_SECS/);
  assert.match(runner, /LOCAL_E2E_DREAMING_SCAN=PASS/);
  assert.match(runner, /LOCAL_E2E_REAL_INFERENCE=NOT_RUN/);
  assert.match(runner, /LOCAL_E2E_GPOINT_QUEUE_RLS_TENANT_ISOLATION=PASS fixture_role=gpoint_worker_test/);
  assert.match(runner, /c\.relkind IN \('r','p'\)/);
  assert.match(runner, /\[ "\$eros_rls_enabled" = "\$eros_tables" \]/);
  assert.match(runner, /LOCAL_E2E_EROS_DATABASE_RLS_LIMITATION=CONFIRMED tables=\$eros_tables.*runtime_role_rows=\$eros_admin_personas strict_role_rows=\$eros_strict_personas policies=\$eros_policy_count/);
  assert.match(runner, /LOCAL_E2E_EROS_DATABASE_USER_RLS=NOT_AVAILABLE stock_api_ownership_test=PASS/);
});

test('runtime Eros profiles preserve the dreaming scan output contract and parameters-only arc rewrite', () => {
  for (const name of ['eros-production-model-config.toml']) {
    const config = readFileSync(new URL(name, directory), 'utf8');
    const dreaming = config.split(/^\[tasks\.dreaming_scan\][ \t]*$/m)[1]?.split(/^\[tasks\./m)[0] ?? '';
    const arc = config.split(/^\[tasks\.arc_rewrite\][ \t]*$/m)[1]?.split(/^\[tasks\./m)[0] ?? '';
    assert.match(config, /^\[tasks\.dreaming_scan\]/m, name);
    assert.match(config, /^\[tasks\.arc_rewrite\]/m, name);
    assert.doesNotMatch(config, /^\[tasks\.memory_extraction\]/m, name);
    assert.match(dreaming, /filter_prompt\s*=\s*"""/, name);
    assert.doesNotMatch(arc, /filter_prompt\s*=/, name);
    if (name === 'eros-production-model-config.toml') {
      assert.match(dreaming, /"memories"\s*:/, name);
      assert.match(dreaming, /"episode"\s*:/, name);
      assert.match(dreaming, /"journal"\s*:/, name);
      assert.match(dreaming, /"basis"\s*:/, name);
      assert.match(dreaming, /"domain"\s*:\s*"circumstance"/, name);
      assert.match(dreaming, /temperature\s*=\s*0\.2/, name);
      assert.match(arc, /temperature\s*=\s*0\.3/, name);
    } else {
      assert.match(dreaming, /memories must be an array of objects with string content and category fields/i, name);
      assert.match(dreaming, /additional fields may be included and are stored by Eros as opaque metadata/i, name);
      assert.doesNotMatch(dreaming, /privacy rules|never retain|non-sensitive|return only|0–10|0-10|sensitive data/i, name);
      assert.match(dreaming, /temperature\s*=\s*1\.0/, name);
      assert.match(arc, /temperature\s*=\s*1\.0/, name);
    }
  }
  const fixture = readFileSync(new URL('test-model-config.toml', directory), 'utf8');
  const fixtureDreaming = fixture.split('[tasks.dreaming_scan]')[1]?.split('\n[tasks.')[0] ?? '';
  assert.match(fixtureDreaming, /SYNTHETIC_DREAMING_SCAN_RESULT/);
  assert.match(fixtureDreaming, /local deterministic fixture recognizes only its marked synthetic test inputs/i);
  assert.doesNotMatch(fixtureDreaming, /privacy rules|never retain .*credentials/i);
});

test('Ordinary GPoint dialogue leaves memory to Eros; only owner-scoped synthetic diagnostics may override it', () => {
  const adapter = readFileSync(new URL('../../apps/api/src/eros-adapter.ts', import.meta.url), 'utf8');
  const responsePrompt = readFileSync(new URL('../../apps/api/src/eros-response-prompt.js', import.meta.url), 'utf8');
  const workerContract = readFileSync(new URL('../../apps/api/src/eros-worker-contract.ts', import.meta.url), 'utf8');
  const messages = readFileSync(new URL('../../apps/api/src/messages.ts', import.meta.url), 'utf8');
  const subscribers = readFileSync(new URL('../../apps/api/src/codex-test-subscriber.ts', import.meta.url), 'utf8');
  const codex = readFileSync(new URL('../../apps/api/src/codex-chat.ts', import.meta.url), 'utf8');
  assert.match(adapter, /options\.memoryScope === undefined \? \{\} : \{ memory_scope: options\.memoryScope \}/);
  assert.match(adapter, /options\.forceNew \? \{ \.\.\.body, force_new: true \} : body/);
  assert.match(adapter, /client\.startSession\(identity\.userId, genomeId, mappedInstanceId \?\? undefined\)/);
  assert.doesNotMatch(messages, /memory_scope|memoryScope|force_new|forceNew/);
  assert.match(messages, /await eros\.sendMessage\(identity\.userId, session\.sessionId, clientMessageId, text, \{\s*creatorId: identity\.creatorId, instanceId: identity\.relationshipId,\s*\}, \{\s*\.\.\.\(trait \? \{ contentTrait: trait \} : \{\}\),\s*\.\.\.\(giftTrait \? \{ giftTrait \} : \{\}\)\s*\}\)/);
  assert.match(subscribers, /memoryScope === undefined \? undefined : \{ memoryScope \}/);
  assert.match(subscribers, /await loadOwnedSubscriber\(db, ownerUserId, creatorId, subscriberId\)/);
  assert.match(subscribers, /status: 'DRAFT', isTestPersona: true/);
  assert.match(subscribers, /owners: \{ some: \{ userId: ownerUserId \} \}/);
  assert.match(codex, /async sendTestPersonaSubscriberMessage\([\s\S]*?const ownerUserId = await this\.testPersonaManagementOwner\(headers\);\s*try \{\s*return await sendCodexTestSubscriberMessage/);
  assert.doesNotMatch(responsePrompt, /memories|memory/i);
  const dialoguePrompt = workerContract.split('const GPOINT_EROS_DIALOGUE_ADAPTER = `')[1]?.split('`;')[0] ?? '';
  assert.ok(dialoguePrompt, 'the GPoint dialogue adapter prompt is present');
  assert.doesNotMatch(dialoguePrompt, /memories|memory/i);
});

test('local Worker fixture refuses non-isolated or non-local mode', () => {
  const worker = readFileSync(new URL('local-test-worker.py', directory), 'utf8');
  assert.match(worker, /GPOINT_EROS_WORKER_LOCAL_TEST/);
  assert.match(worker, /http:\/\/127\.0\.0\.1:3000\/gpoint-worker/);
  assert.match(worker, /DETERMINISTIC_LOCAL_E2E_REPLY/);
  assert.match(worker, /SYNTHETIC_DREAMING_SCAN_RESULT/);
  assert.match(worker, /purpose == 'eros_chat_completion'/);
  assert.match(worker, /SYNTH_CITY_ZEPHYRBAY/);
  const compose = readFileSync(new URL('compose.local-test.yml', directory), 'utf8');
  assert.match(compose, /GPOINT_CHAT_POLICY_TENANT_ID: \$\{EROS_TEST_TENANT_ID/);
  assert.match(compose, /GPOINT_EROS_WORKER_TOKEN: \$\{EROS_TEST_WORKER_TOKEN/);
  assert.match(compose, /GPOINT_EROS_WORKER_URL: http:\/\/127\.0\.0\.1:3000\/gpoint-worker/);
  assert.doesNotMatch(compose, /GPOINT_AGATA_WORKER_(?:URL|TOKEN|LOCAL_TEST)/);
});

test('local Worker fixture treats SIGTERM as a clean stop, not a job timeout', () => {
  const worker = readFileSync(new URL('./local-test-worker.py', import.meta.url), 'utf8');
  assert.match(worker, /if not stopped and time\.monotonic\(\) >= deadline:/);
});

test('local Eros E2E verifies age-gated access and persisted consent state separately', () => {
  const runner = readFileSync(new URL('./run-local-e2e.sh', import.meta.url), 'utf8');
  const e2e = readFileSync(new URL('./local-test-e2e.mjs', import.meta.url), 'utf8');
  assert.match(runner, /INSERT INTO "GpointChatPolicyProfile"/);
  assert.match(e2e, /\/age-assurance\/self-attest/);
  assert.match(e2e, /\/messages\/consent/);
  assert.match(e2e, /\/messages\/consent\/revoke/);
  assert.match(e2e, /assert\.equal\(ageGate\.status, 403\)/);
  assert.match(e2e, /AGE_ASSURANCE_REQUIRED/);
  assert.match(e2e, /assert\.equal\(revokedState\.data\?\.longTermMemory, false\)/);
  assert.match(e2e, /assert\.equal\(noConsent\.status, 201,/);
  assert.match(e2e, /assert\.equal\(restoredConsent\.data\?\.longTermMemory, true\)/);
  assert.doesNotMatch(e2e, /CHAT_CONSENT_REQUIRED/);
  assert.match(e2e, /await assertStockApiUserIsolation\(\)/);
  assert.doesNotMatch(e2e, /setFixtureState/);
});

test('Compose exposes no test service outside the internal Docker network', (context) => {
  const environment = {
    ...process.env,
    EROS_IMAGE: 'gpoint-eros:test',
    EROS_TEST_PROJECT: 'me36_synthetic_run',
    EROS_TEST_ADMIN_PASSWORD: 'synthetic-only-test-password',
    EROS_TEST_GPOINT_API_KEY: 'synthetic-only-api-key',
    EROS_TEST_BRIDGE_SIGNING_SECRET: 'synthetic-only-bridge-signing-secret-at-least-32-bytes',
    EROS_TEST_TENANT_ID: '7508f36f-774a-48aa-8c6b-42f6f160415d',
    EROS_TEST_SUPABASE_JWT_SECRET: 'synthetic-only-jwt-secret-at-least-32-bytes',
    EROS_TEST_GENOME_WRITE_SECRET: 'synthetic-only-genome-write-secret-at-least-32-bytes',
    EROS_TEST_TELEGRAM_BOT_TOKEN: 'synthetic-only-telegram-token',
    EROS_TEST_TELEGRAM_WEBHOOK_SECRET: 'synthetic-only-webhook-secret',
    EROS_TEST_WORKER_TOKEN: 'synthetic-only-worker',
    EROS_TEST_OPENROUTER_API_KEY: '',
  };
  const result = spawnSync(
    'docker',
    ['compose', '-f', 'services/eros-engine/compose.local-test.yml', '--profile', 'test', '--profile', 'worker', 'config', '--format', 'json'],
    { encoding: 'utf8', env: environment },
  );

  if (result.error?.code === 'ENOENT') return context.skip('Docker CLI not installed');
  assert.equal(result.status, 0, result.stderr);
  const compose = JSON.parse(result.stdout);
  assert.equal(compose.services['gpoint-api'].ports, undefined);
  assert.equal(compose.services['gpoint-worker'].ports, undefined);
  assert.equal(compose.services.eros.environment.OPENROUTER_API_KEY, '');
  assert.equal(Object.hasOwn(compose.services.eros.environment, 'EROS_TEST_OPENROUTER_STARTUP_SENTINEL'), false);
  assert.equal(compose.networks.eros_test.internal, true);
});

test('Docker endpoint must be the local Mac Unix socket', () => {
  const socketExists = (path) => path === '/Users/synthetic/.docker/run/docker.sock';
  assert.equal(
    validateDockerEndpoint('unix:///Users/synthetic/.docker/run/docker.sock', {
      home: '/Users/synthetic',
      socketExists,
    }),
    '/Users/synthetic/.docker/run/docker.sock',
  );
  assert.throws(
    () => validateDockerEndpoint('tcp://192.0.2.7:2376', { home: '/Users/synthetic', socketExists }),
    /local_unix_socket_required/,
  );
  assert.throws(
    () => validateDockerEndpoint('unix:///tmp/forwarded-docker.sock', { home: '/Users/synthetic', socketExists }),
    /unapproved_docker_socket/,
  );
  assert.throws(
    () => validateDockerEndpoint('unix:///Users/synthetic/.docker/run/docker.sock', {
      home: '/Users/synthetic',
      socketExists: () => false,
    }),
    /docker_socket_unavailable/,
  );
});

test('GitHub Prepare accepts only its pinned setup-docker Unix socket context', () => {
  const runnerBase = '/home/runner/_temp/gpoint-setup-docker';
  const socket = `${runnerBase}/run-12345678/docker.sock`;
  const socketExists = (path) => path === socket;
  assert.equal(validateDockerEndpoint(`unix://${socket}`, {
    home: '/home/runner',
    socketExists,
    githubActions: true,
    dockerContext: 'gpoint-setup-docker',
    runnerTemp: '/home/runner/_temp',
    runtimeBasedir: runnerBase,
  }), socket);
  assert.throws(() => validateDockerEndpoint(`unix://${socket}`, {
    home: '/home/runner', socketExists, githubActions: false,
    dockerContext: 'gpoint-setup-docker', runtimeBasedir: runnerBase,
  }), /unapproved_docker_socket/);
  assert.throws(() => validateDockerEndpoint('tcp://192.0.2.7:2376', {
    home: '/home/runner', socketExists, githubActions: true,
    dockerContext: 'gpoint-setup-docker', runtimeBasedir: runnerBase,
  }), /local_unix_socket_required/);
  assert.throws(() => validateDockerEndpoint('unix:///tmp/forwarded-docker.sock', {
    home: '/home/runner', socketExists, githubActions: true,
    dockerContext: 'gpoint-setup-docker', runtimeBasedir: runnerBase,
  }), /unapproved_docker_socket/);
  assert.throws(() => validateDockerEndpoint(`unix://${socket}`, {
    home: '/home/runner', socketExists, githubActions: true,
    dockerContext: 'other', runtimeBasedir: runnerBase,
  }), /unapproved_docker_socket/);
  assert.throws(() => validateDockerEndpoint(`unix://${runnerBase}/forwarded.sock`, {
    home: '/home/runner', socketExists, githubActions: true,
    dockerContext: 'gpoint-setup-docker', runtimeBasedir: runnerBase,
    runnerTemp: '/home/runner/_temp',
  }), /unapproved_docker_socket/);
});

test('Native release uses its pinned Buildx action and has no legacy Prepare workflow', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/gpoint-release.yml', directory), 'utf8');
  assert.match(workflow, /uses: docker\/setup-buildx-action@[0-9a-f]{40}/);
  assert.doesNotMatch(workflow, /name: Build stock Eros test image/);
  assert.match(workflow, /name: Run patched Eros SQLx and synthetic conversation E2E on built images/);
  assert.doesNotMatch(workflow, /setup-docker-action|gpoint-setup-docker|gpoint-prepare\.yml/);
});

test('Eros image requires the exact V10.10 patch set and rejects mismatched patches', () => {
  const policy = readFileSync(new URL('local-test-policy.mjs', directory), 'utf8');
  assert.match(policy, /com\.gpoint\.integration\.revision/);
  const upstream = readFileSync(new URL('upstream.sha', directory), 'utf8').trim();
  const patchSha = createHash('sha256')
    .update(readFileSync(new URL('patches/0005-english-noise-cancellation.patch', directory)))
    .digest('hex');
  const reference = `gpoint-eros:patched-${upstream}-${patchSha}`;
  const metadata = {
    id: `sha256:${'a'.repeat(64)}`,
    os: 'linux',
    architecture: 'amd64',
    source: 'https://github.com/etherfunlab/eros-engine',
    upstreamRevision: upstream,
    patchSha256: `sha256:${patchSha}`,
    buildRevision: upstream,
  };
  assert.equal(validateErosImageInspection(reference, metadata), metadata.id);
  const candidateSha = 'b'.repeat(40);
  assert.equal(validateErosImageInspection(`gpoint-eros-pilot:${candidateSha}`, {
    ...metadata,
    integrationRevision: candidateSha,
  }), metadata.id);
  assert.throws(() => validateErosImageInspection(`gpoint-eros-pilot:${candidateSha}`, {
    ...metadata,
    integrationRevision: 'c'.repeat(40),
  }), /eros_integration_revision_mismatch/);
  assert.throws(() => validateErosImageInspection(`gpoint-eros-pilot:${candidateSha}`, metadata), /eros_integration_revision_missing/);
  assert.throws(() => validateErosImageInspection('gpoint-eros:latest', metadata), /patched_eros_image_tag_required/);
  assert.throws(() => validateErosImageInspection(reference, { ...metadata, patchSha256: 'sha256-of-a-patch' }), /eros_patch_set_mismatch/);
  assert.throws(() => validateErosImageInspection(reference, { ...metadata, id: 'mutable-tag' }), /immutable_image_id_required/);
});

test('the Eros patch applier and existing builder pin and apply the V10.10 patch', () => {
  const applier = readFileSync(new URL('apply-patches.sh', directory), 'utf8');
  const builder = readFileSync(new URL('build-stock-image.sh', directory), 'utf8');
  assert.match(applier, /eros_v10_10_patch_incompatible/);
  assert.match(applier, /git .* apply/);
  assert.match(applier, /0005-english-noise-cancellation\.patch/);
  assert.match(builder, /eros_source_not_clean/);
  assert.match(builder, /upstream\.sha/);
  assert.match(builder, /apply-patches\.sh/);
  assert.match(builder, /patch-set\.sha256=sha256:/);
});

test('the local fixture provisions through the stock genome-write API and verifies the GPoint mapping', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  const compose = readFileSync(new URL('compose.local-test.yml', directory), 'utf8');
  const e2e = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  const schema = readFileSync(new URL('../../packages/db/prisma/schema.prisma', directory), 'utf8');
  assert.doesNotMatch(runner, /seed-personas/);
  assert.match(runner, /LOCAL_E2E_STOCK_PERSONA_PROVISIONING=PASS created_by_telegram_connect=YES/);
  assert.match(runner, /LOCAL_E2E_GPOINT_GENOME_MAPPING=PASS/);
  assert.match(compose, /GENOME_WRITE_SECRET: \$\{EROS_TEST_GENOME_WRITE_SECRET/);
  assert.match(compose, /EROS_GENOME_WRITE_SECRET: \$\{EROS_TEST_GENOME_WRITE_SECRET/);
  assert.match(e2e, /createGenome\(expected, erosGenomeCardFor\('Eros Test Persona'\)\)/);
  assert.match(e2e, /TelegramChannelVerificationController/);
  assert.match(e2e, /myChatMember/);
  assert.match(e2e, /LOCAL_E2E_TELEGRAM_CHANNEL_CONNECT=PASS/);
  assert.match(e2e, /creatorOwner\.findFirst/);
  assert.match(schema, /model ErosRelationshipMapping/);
  assert.match(schema, /erosGenomeId String\? @unique @db\.Uuid/);
  assert.match(schema, /model ErosGenomeProvisioningJob/);
});

test('restart-history assertions cover all turns and initial temporal facts', () => {
  const e2e = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  assert.match(e2e, /assertCompleteHistory/);
  assert.match(e2e, /SYNTH_CITY_ZEPHYRBAY/);
  assert.match(e2e, /SYNTH_OLD_2026-10-22_18:40/);
  assert.match(e2e, /SYNTH_CURRENT_2026-10-23_19:15/);
  assert.match(e2e, /users\.length,\s*expectedTurns/);
  assert.match(e2e, /assistants\.length,\s*expectedTurns/);
  assert.match(e2e, /--recall-only/);
  assert.match(e2e, /SYNTH_RECALL_CONFIRMED/);
  assert.equal((e2e.match(/LOCAL_E2E_RESTART_HISTORY=PASS/g) ?? []).length, 1);
});

test('stock Eros API E2E exercises owner-bound session listing and foreign-session denial', () => {
  const e2e = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.match(e2e, /LOCAL_E2E_STOCK_API_USER_ISOLATION=PASS/);
  assert.match(e2e, /foreignUserId/);
  assert.match(e2e, /client\.sessions\(foreignUserId\)/);
  assert.match(e2e, /client\.history\(foreignUserId, ownSession\.sessionId/);
  assert.match(e2e, /result\.reason\.status === 403/);
  assert.match(runner, /exec -w "\$api_root\/apps\/api" -T gpoint-api node --import tsx "\$api_root\/services\/eros-engine\/local-test-e2e\.mjs"/);
  assert.match(runner, /LOCAL_E2E_GPOINT_QUEUE_RLS_TENANT_ISOLATION=PASS fixture_role=gpoint_worker_test/);
  assert.match(runner, /LOCAL_E2E_EROS_DATABASE_USER_RLS=NOT_AVAILABLE stock_api_ownership_test=PASS/);
});

test('synthetic topic replies preserve a non-duplicated provider recall window', () => {
  const worker = readFileSync(new URL('./local-test-worker.py', directory), 'utf8');
  // Execute just the deterministic fixture function, never the live worker loop.
  const result = spawnSync('python3', ['-c', "import ast, contextlib, io, json, re, sys\nfrom collections import Counter\n\ntree = ast.parse(sys.stdin.read())\nfixture = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'deterministic_inference')\nscope = {'json': json, 're': re}\nexec(compile(ast.Module(body=[fixture], type_ignores=[]), '<synthetic fixture>', 'exec'), scope)\ninfer = scope['deterministic_inference']\ndef call(messages):\n    return infer({'purpose': 'eros_chat_completion', 'request': {'messages': messages}})\n\nfacts = ['SYNTH_CITY_ZEPHYRBAY', 'SYNTH_OLD_2026-10-22_18:40', 'SYNTH_CURRENT_2026-10-23_19:15']\nhistory = [{'role': 'user', 'content': ' '.join(facts)}, {'role': 'assistant', 'content': 'DETERMINISTIC_LOCAL_E2E_REPLY'}]\nreplies = []\nfor number in range(1, 14):\n    history.append({'role': 'user', 'content': f'Topic switch {number}: unrelated synthetic topic.'})\n    reply = call(history)\n    replies.append(reply)\n    history.append({'role': 'assistant', 'content': reply})\n    assert reply == f'DETERMINISTIC_LOCAL_E2E_REPLY_TOPIC_{number}'\n\nhistory.append({'role': 'user', 'content': 'SYNTH_RECALL_PROBE: recall the earlier facts.'})\nwindow = history[-17:]\ncounts = Counter(item['content'] for item in window)\n# The native byte-exact echo rule removes all repeated rows except the driving user.\nwindow = [item for index, item in enumerate(window) if counts[item['content']] == 1 or index == len(window)-1]\nassert len(window) == 17\nassert not any(fact in row['content'] for row in window for fact in facts)\ndef recall(memory):\n    out = io.StringIO()\n    with contextlib.redirect_stdout(out):\n        reply = call([{'role': 'system', 'content': '[relationship_memories]\\n' + memory[0] + '\\n[user_profile]\\n' + ' '.join(memory[1:])}] + window)\n    return {'reply': reply, 'log': out.getvalue()}\nprint(json.dumps({'replies': replies, 'baseline': call([{'role': 'user', 'content': 'Ordinary setup turn'}]),\n                  'complete': recall(facts), 'missing': recall(facts[:-1])}))"], {
    input: worker, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || String(result.error ?? ''));
  const evidence = JSON.parse(result.stdout);
  assert.deepEqual(evidence.replies, Array.from({ length: 13 }, (_, index) =>
    `DETERMINISTIC_LOCAL_E2E_REPLY_TOPIC_${index + 1}`));
  assert.equal(evidence.baseline, 'DETERMINISTIC_LOCAL_E2E_REPLY');
  assert.match(evidence.complete.reply, /^SYNTH_RECALL_CONFIRMED /);
  assert.equal(readProviderContextEvidence(evidence.complete.log).status, 'PASS');
  assert.equal(evidence.missing.reply, 'SYNTH_RECALL_MISSING');
  assert.equal(readProviderContextEvidence(evidence.missing.log).status, 'BLOCKED');
});

test('provider context evidence reports PASS when one context contains every recall fact', () => {
  const log = JSON.stringify({
    event: 'LOCAL_TEST_PROVIDER_CONTEXT',
    message_count: 14,
    recent_history_count: 12,
    user_message_count: 7,
    last_user_is_recall_probe: true, previous_exchange_present: true,
    city_durable_memory_section_present: true,
    old_meeting_durable_memory_section_present: true,
    current_meeting_durable_memory_section_present: true,
    city_absent_from_recent_history: true,
    old_meeting_absent_from_recent_history: true,
    current_meeting_absent_from_recent_history: true,
  });
  assert.deepEqual(readProviderContextEvidence(log), {
    status: 'PASS',
    record_count: 1,
    ignored_record_count: 0,
    message_count: 14,
    recent_history_count: 12,
    missing_facts: [],
  });
});

test('provider context evidence rejects absent or malformed recall records', () => {
  const complete = {
    event: 'LOCAL_TEST_PROVIDER_CONTEXT',
    message_count: 14,
    recent_history_count: 12,
    user_message_count: 7,
    last_user_is_recall_probe: true, previous_exchange_present: true,
    city_durable_memory_section_present: true,
    old_meeting_durable_memory_section_present: true,
    current_meeting_durable_memory_section_present: true,
    city_absent_from_recent_history: true,
    old_meeting_absent_from_recent_history: true,
    current_meeting_absent_from_recent_history: true,
  };
  assert.throws(() => readProviderContextEvidence(''), /provider_context_record_missing/);
  assert.throws(() => readProviderContextEvidence('{"event":"LOCAL_TEST_PROVIDER_CONTEXT"'), /provider_context_record_malformed/);
  assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...complete, city_durable_memory_section_present: 'yes' })), /provider_context_fact_invalid:city_durable_memory_section_present/);
  assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...complete, message_count: 0 })), /provider_context_message_count_invalid/);
  assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...complete, recent_history_count: -1 })), /provider_context_recent_history_count_invalid/);
  assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...complete, last_user_is_recall_probe: 'yes' })), /provider_context_probe_flag_invalid/);
  assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...complete, previous_exchange_present: 'yes' })), /provider_context_exchange_flag_invalid/);
  for (const invalid of [
    { recent_history_count: 2 }, { user_message_count: 1 }, { previous_exchange_present: false },
  ]) {
    assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...complete, ...invalid })), /provider_context_probe_record_missing/);
  }
  assert.equal(readProviderContextEvidence(JSON.stringify({
    ...complete, recent_history_count: 3, user_message_count: 2,
  })).status, 'PASS');
});

test('provider context fixture attributes old facts to durable memory sections outside recent history', () => {
  const worker = readFileSync(new URL('./local-test-worker.py', import.meta.url), 'utf8');
  assert.match(worker, /durable_memory_section_present/);
  assert.match(worker, /get\('role'\) == 'system'/);
  assert.match(worker, /recent_history/);
  assert.match(worker, /absent_from_recent_history/);
  assert.match(worker, /user_profile\|relationship_memories/);
});

test('multiple provider contexts report BLOCKED when any lacks a recall fact', () => {
  const complete = {
    event: 'LOCAL_TEST_PROVIDER_CONTEXT',
    message_count: 14,
    recent_history_count: 12,
    user_message_count: 7,
    last_user_is_recall_probe: true, previous_exchange_present: true,
    city_durable_memory_section_present: true,
    old_meeting_durable_memory_section_present: true,
    current_meeting_durable_memory_section_present: true,
    city_absent_from_recent_history: true,
    old_meeting_absent_from_recent_history: true,
    current_meeting_absent_from_recent_history: true,
  };
  const repeated = `${JSON.stringify(complete)}\n${JSON.stringify({ ...complete, message_count: 15, current_meeting_durable_memory_section_present: false })}`;
  assert.deepEqual(readProviderContextEvidence(repeated), {
    status: 'BLOCKED',
    record_count: 2,
    ignored_record_count: 0,
    message_count: 15,
    recent_history_count: 12,
    missing_facts: ['current_meeting_durable_memory_section_present'],
  });
  assert.deepEqual(readProviderContextEvidence(JSON.stringify({ ...complete, city_absent_from_recent_history: false })), {
    status: 'BLOCKED', record_count: 1, ignored_record_count: 0, message_count: 14, recent_history_count: 12, missing_facts: ['city_absent_from_recent_history'],
  });
});

test('provider context ignores Eros system tasks whose latest user message is not the recall probe', () => {
  const relevant = {
    event: 'LOCAL_TEST_PROVIDER_CONTEXT', message_count: 14, recent_history_count: 12,
    user_message_count: 7, last_user_is_recall_probe: true, previous_exchange_present: true,
    city_durable_memory_section_present: true, old_meeting_durable_memory_section_present: true,
    current_meeting_durable_memory_section_present: true, city_absent_from_recent_history: true,
    old_meeting_absent_from_recent_history: true, current_meeting_absent_from_recent_history: true,
  };
  const irrelevant = { ...relevant, message_count: 2, user_message_count: 1, last_user_is_recall_probe: false, previous_exchange_present: false,
    recent_history_count: 1,
    city_durable_memory_section_present: false, old_meeting_durable_memory_section_present: false,
    current_meeting_durable_memory_section_present: false };
  assert.deepEqual(readProviderContextEvidence(`${JSON.stringify(irrelevant)}\n${JSON.stringify(relevant)}`), {
    status: 'PASS', record_count: 1, ignored_record_count: 1, message_count: 14,
    recent_history_count: 12, missing_facts: [],
  });
  assert.throws(() => readProviderContextEvidence(JSON.stringify({ ...irrelevant, last_user_is_recall_probe: true })), /provider_context_probe_record_missing/);
});

test('cleanup path verifies the disposable Compose project is gone', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.ok(runner.indexOf('compose restart eros') < runner.indexOf('--history-only'), 'history pass must follow an Eros restart');
  assert.match(runner, /docker_local logs --tail 100 "\$migrator_container"/);
  assert.match(runner, /LOCAL_E2E_MIGRATOR_LOG_BEGIN/);
  assert.match(runner, /cleanup_failed/);
  assert.match(runner, /compose down --volumes --remove-orphans/);
  assert.match(runner, /for container in \$\{containers:-\}/);
  assert.match(runner, /docker_local inspect "\$container" --format/);
  assert.match(runner, /if \[ "\$container_owner" = "\$project" \]/);
  assert.match(runner, /docker_local rm -f "\$container"/);
  assert.match(runner, /docker_local ps -aq --filter/);
  assert.match(runner, /docker_local network ls -q --filter/);
  assert.match(runner, /network_name.*\$\{project\}_eros_test/);
  assert.match(runner, /network_containers" = 0/);
  assert.match(runner, /docker_local network rm "\$network"/);
  assert.match(runner, /LOCAL_E2E_CLEANUP=PASS/);
});

test('dreaming scan, durable retrieval and provider context are checked by the runner', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.match(runner, /context_result=\$\(printf/);
  assert.match(runner, /LOCAL_E2E_PROVIDER_CONTEXT=PASS/);
  assert.match(runner, /LOCAL_E2E_DREAMING_SCAN=PASS/);
  assert.match(runner, /LOCAL_E2E_DURABLE_MEMORY=PASS/);
  assert.match(runner, /--recall-only/);
  assert.doesNotMatch(runner, /classified_at/);
  assert.match(runner, /SELECT count\(\*\) FROM engine\.companion_memories WHERE session_id =/);
});

test('dreaming idle fixture ages the stock Eros scan-state clock', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.match(runner, /WITH aged_scan_state AS \(UPDATE engine\.relationship_scan_state SET last_turn_at = now\(\) - interval '2 minutes' WHERE instance_id =/);
  assert.match(runner, /AND pending_turns >= 3 RETURNING pending_turns\) SELECT pending_turns FROM aged_scan_state/);
});

test('standalone PostgreSQL integration container is owned by and cleaned with its project', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  assert.match(runner, /integration_container="\$\{project\}-worker-integration"/);
  assert.match(runner, /--label "com\.docker\.compose\.project=\$project"/);
  assert.match(runner, /inspect_run_container "\$integration_container"/);
  assert.match(runner, /docker_local rm -f "\$integration_container"/);
});

test('runner records each verified image immediately and fails closed on unmanifested partial builds', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  const imageTools = readFileSync(new URL('local-e2e-image-tools.sh', directory), 'utf8');
  assert.match(runner, /run_manifest=/);
  assert.match(runner, /\$\{project\}-gpoint-api:latest/);
  assert.match(runner, /\$\{project\}-gpoint-api-migrate:latest/);
  assert.match(runner, /\$\{project\}-gpoint-worker:latest/);
  assert.match(runner, /case "\$image_ref" in/);
  assert.match(runner, /compose --profile worker build "\$service"/);
  assert.match(runner, /manifest_entry=\$\(awk/);
  assert.match(runner, /LOCAL_E2E_IMAGE_OWNERSHIP=UNVERIFIED/);
  assert.match(runner, /not_in_manifest/);
  assert.match(runner, /local-e2e-image-tools\.sh/);
  assert.match(imageTools, /No such image: \$1/);
  assert.match(imageTools, /grep -Fiq/);
  assert.doesNotMatch(imageTools, /\brg\b/);
  assert.match(imageTools, /reason=daemon_or_cli_error/);
  assert.match(imageTools, /No such object: \$1/);
  assert.match(imageTools, /LOCAL_E2E_CONTAINER_INSPECT=FAIL/);
  assert.match(runner, /reason=manifest_image_missing/);
  assert.match(runner, /phase=preflight/);
  assert.match(runner, /image_identity=\$\(inspect_run_image "\$image_ref"\)/);
  assert.match(runner, /Record each image immediately/);
  assert.match(runner, /grep -Ei -C 2/);
  assert.doesNotMatch(runner, /\brg\b/);
  assert.doesNotMatch(runner, /image_tags_eligible/);
  assert.match(runner, /image_id=/);
  assert.match(runner, /com\.gpoint\.me36\.run/);
  assert.match(runner, /expected_image_id/);
  assert.match(runner, /image_labels.*project/);
  assert.match(runner, /docker_local image rm "\$image_ref"/);
  assert.doesNotMatch(runner, /docker (?:system|builder) prune/);
  assert.doesNotMatch(runner, /docker_local image rm .*\*/);
});

test('image inspection distinguishes found, explicitly missing, empty, and daemon error results', () => {
  const helperPath = fileURLToPath(new URL('local-e2e-image-tools.sh', directory));
  const script = `
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
. "$1"
docker_local(){
  case "$MOCK_MODE" in
    found) printf 'sha256:abc|me36_run|gpoint-api' ;;
    missing) printf 'Error response from daemon: no such image: %s\\n' "$MOCK_TAG" >&2; return 1 ;;
    daemon) printf 'Cannot connect to the Docker daemon\\n' >&2; return 1 ;;
    empty) return 0 ;;
  esac
}
if output=$(inspect_run_image "$MOCK_TAG"); then status=0; else status=$?; fi
printf 'status=%s output=%s\\n' "$status" "$output"
`;
  const inspect = (mode) => spawnSync('sh', ['-c', script, 'sh', helperPath], {
    encoding: 'utf8',
    env: { ...process.env, PATH: '/usr/bin:/bin', MOCK_MODE: mode, MOCK_TAG: 'me36_test-gpoint-api:latest' },
  });
  const found = inspect('found');
  assert.equal(found.status, 0);
  assert.match(found.stdout, /status=0 output=sha256:abc\|me36_run\|gpoint-api/);
  const missing = inspect('missing');
  assert.equal(missing.status, 0);
  assert.equal(missing.stdout.trim(), 'status=2 output=');
  const daemon = inspect('daemon');
  assert.equal(daemon.status, 0);
  assert.equal(daemon.stdout.trim(), 'status=1 output=');
  assert.match(daemon.stderr, /reason=daemon_or_cli_error/);
  const empty = inspect('empty');
  assert.equal(empty.status, 0);
  assert.equal(empty.stdout.trim(), 'status=1 output=');
  assert.match(empty.stderr, /reason=empty_result/);
});

test('container inspection distinguishes found, explicitly missing, empty, and daemon error results', () => {
  const helperPath = fileURLToPath(new URL('local-e2e-image-tools.sh', directory));
  const script = `
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
. "$1"
docker_local(){
  case "$MOCK_MODE" in
    found) printf 'container-id|me36_run' ;;
    missing) printf 'error: no such object: %s\\n' "$MOCK_TAG" >&2; return 1 ;;
    daemon) printf 'Cannot connect to the Docker daemon\\n' >&2; return 1 ;;
    empty) return 0 ;;
  esac
}
if output=$(inspect_run_container "$MOCK_TAG"); then status=0; else status=$?; fi
printf 'status=%s output=%s\\n' "$status" "$output"
`;
  const inspect = (mode) => spawnSync('sh', ['-c', script, 'sh', helperPath], {
    encoding: 'utf8',
    env: { ...process.env, PATH: '/usr/bin:/bin', MOCK_MODE: mode, MOCK_TAG: 'me36_test-worker-integration' },
  });
  const found = inspect('found');
  assert.equal(found.status, 0);
  assert.equal(found.stdout.trim(), 'status=0 output=container-id|me36_run');
  const missing = inspect('missing');
  assert.equal(missing.status, 0);
  assert.equal(missing.stdout.trim(), 'status=2 output=');
  const daemon = inspect('daemon');
  assert.equal(daemon.status, 0);
  assert.equal(daemon.stdout.trim(), 'status=1 output=');
  assert.match(daemon.stderr, /reason=daemon_or_cli_error/);
  const empty = inspect('empty');
  assert.equal(empty.status, 0);
  assert.equal(empty.stdout.trim(), 'status=1 output=');
  assert.match(empty.stderr, /reason=empty_result/);
});

test('release E2E reuses built Core and a pinned Worker base without Docker builds', () => {
  const runner = readFileSync(new URL('run-local-e2e.sh', directory), 'utf8');
  const override = readFileSync(new URL('compose.release-test.yml', directory), 'utf8');
  assert.equal((override.match(/build: !reset null/g) ?? []).length, 3);
  assert.match(override, /gpoint-api-migrate:[\s\S]*?GPOINT_E2E_CORE_IMAGE/);
  assert.match(override, /gpoint-api:[\s\S]*?GPOINT_E2E_CORE_IMAGE/);
  assert.match(override, /python:3\.11-slim@sha256:[a-f0-9]{64}/);
  assert.match(runner, /release E2E must never build an image/);
  const ready = runner.indexOf('LOCAL_E2E_READY_IMAGES=PASS');
  const local = runner.indexOf('LOCAL_E2E_IMAGE_BUILD=BEGIN');
  assert.ok(ready >= 0 && local > ready && runner.slice(ready, local).includes('else'));
  for (const line of runner.split('\n').filter(line => /^compose (?:--profile worker )?up /.test(line))) {
    assert.match(line, /--no-build/);
  }
});


test('connected synthetic channel title retains the guarded Eros test slug', () => {
  const runner = readFileSync(new URL('local-test-e2e.mjs', directory), 'utf8');
  const titles = [...runner.matchAll(/title: '([^']+)', username: 'eros_test_persona'/g)].map(match => match[1]);
  assert.equal(titles.length, 2, 'both Telegram metadata paths use the same fixture');
  assert.equal(titles[0], titles[1]);
  const slug = channelSlug(titles[0]);
  assert.match(slug, /^eros-test-[a-z0-9-]{2,48}$/i);
  assert.ok(runner.includes("owner.creator.slug, '" + slug + "'"), 'E2E checks the actual assigned slug');
  assert.match(runner, /isSyntheticErosPair\(syntheticUser,/);
});

test('v3.3.2 recall distinguishes private situation from gated shared profile', () => {
  const worker = readFileSync(new URL('./local-test-worker.py', directory), 'utf8');
  const program = String.raw`import ast, json, re, sys, contextlib, io
tree = ast.parse(sys.stdin.read())
fixture = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'deterministic_inference')
scope = {'json': json, 're': re}
exec(compile(ast.Module(body=[fixture], type_ignores=[]), '<fixture>', 'exec'), scope)
city = 'SYNTH_CITY_ZEPHYRBAY'
meetings = 'SYNTH_OLD_2026-10-22_18:40 SYNTH_CURRENT_2026-10-23_19:15'
def probe(system, marker, recent='unrelated'):
    messages = [{'role': 'system', 'content': system}]
    messages += [{'role': 'user', 'content': recent}, {'role': 'assistant', 'content': 'previous reply'}]
    messages.append({'role': 'user', 'content': marker})
    with contextlib.redirect_stdout(io.StringIO()):
        return scope['deterministic_inference']({'purpose': 'eros_chat_completion', 'request': {'messages': messages}})
private = '[relationship_memories]\n' + city
profile = '[user_profile]\n' + meetings
assert probe(private, 'SYNTH_EARLY_RECALL_PROBE') == 'SYNTH_EARLY_RECALL_RESTRICTED'
assert probe(private + '\n' + profile, 'SYNTH_EARLY_RECALL_PROBE') == 'SYNTH_EARLY_RECALL_MISMATCH'
assert probe(private, 'SYNTH_RECALL_PROBE') == 'SYNTH_RECALL_MISSING'
assert probe(private + '\n' + profile, 'SYNTH_RECALL_PROBE').startswith('SYNTH_RECALL_CONFIRMED')
assert probe(private + '\n' + profile, 'SYNTH_RECALL_PROBE', city) == 'SYNTH_RECALL_MISSING'
assert probe(private + '\n[other_section]\n' + meetings, 'SYNTH_RECALL_PROBE') == 'SYNTH_RECALL_MISSING'
assert probe(private + ' ' + meetings, 'SYNTH_RECALL_PROBE') == 'SYNTH_RECALL_MISSING'
messages = [{'role': 'system', 'content': private + '\n' + profile},
            {'role': 'user', 'content': city},
            {'role': 'assistant', 'content': 'old reply'},
            {'role': 'user', 'content': 'unrelated'},
            {'role': 'assistant', 'content': 'recent reply'},
            {'role': 'user', 'content': 'SYNTH_RECALL_PROBE'}]
with contextlib.redirect_stdout(io.StringIO()):
    assert scope['deterministic_inference']({'purpose': 'eros_chat_completion', 'request': {'messages': messages}}) == 'SYNTH_RECALL_MISSING'
messages[1]['content'] = 'unrelated'
messages[-2]['role'] = 'user'
with contextlib.redirect_stdout(io.StringIO()):
    assert scope['deterministic_inference']({'purpose': 'eros_chat_completion', 'request': {'messages': messages}}) == 'SYNTH_RECALL_MISSING'
`;
  const result = spawnSync('python3', ['-c', program], { input: worker, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error ?? ''));
});

test('isolated recall runs restricted then permitted and fails closed on missing evidence', () => {
  const runner = readFileSync(new URL('./run-local-e2e.sh', directory), 'utf8');
  const early = runner.indexOf('--early-recall-only');
  const seed = runner.indexOf('WITH advanced AS (UPDATE engine.companion_affinity');
  const permitted = runner.indexOf('--recall-only');
  assert.ok(early > 0 && seed > early && permitted > seed);
  assert.match(runner.slice(seed - 180, permitted), /compose exec -T postgres psql -U eros_test_admin -d eros_test/);
  assert.match(runner.slice(seed, permitted), /session_id = .*instance_id = .*user_id = /);
  assert.match(runner, /LOCAL_E2E_MEMORY_RECALL=FAIL reason=provider_context_missing[^\n]*\n\s*exit 1/);
});
