import test from 'node:test';
import { createHash } from 'node:crypto';
import { SmartImportAnalyzer } from '../src/smart-import-ai.js';
import { canRetrySmartImportForPolicy, matchesStoredSmartImportVersion } from '../src/smart-import-diagnostics.js';
import { importVersion } from '../src/smart-import-queue.js';

test('stored photo revisions verify after JSONB reorders Telegram object fields', () => {
  const original = { message_id: 7, chat: { id: 1 }, caption: 'caption',
    photo: [{ file_id: 'a', file_unique_id: 'b', file_size: 20, width: 10, height: 12 }],
    caption_entities: [{ offset: 0, length: 7, type: 'text_link', url: 'https://example.test' }] } as any;
  const stored = { ...original, photo: [{ width: 10, height: 12, file_id: 'a', file_size: 20, file_unique_id: 'b' }],
    caption_entities: [{ type: 'text_link', length: 7, offset: 0, url: 'https://example.test' }] };
  const version = importVersion(original);
  assert.notEqual(importVersion(stored), version);
  assert.equal(matchesStoredSmartImportVersion(stored, version), true);
  assert.equal(matchesStoredSmartImportVersion({ ...stored, caption: 'changed' }, version), false);
  assert.equal(matchesStoredSmartImportVersion({ ...stored, photo: [{ ...stored.photo[0], file_id: 'changed' }] }, version), false);
});

test('policy retry requires a settled participant-scope review and a fresh revision', () => {
  const input = {
    jobId: 'job', state: 'REVIEW', reason: 'analysis-uncertain', archived: false, grouped: false,
    sourceCurrent: true, latest: true, postExists: false, policyVersion: 'v9',
    usage: { ledger: true, attempted: true, eventId: 'event' },
    event: { id: 'event', entityId: 'job', entityType: 'SMART_IMPORT_JOB', eventType: 'SMART_IMPORT_AI_COST',
      metadataJson: { state: 'SETTLED', actual: .001 } },
    result: { analysisDiagnostics: [{ validation: 'VALID', branch: 'analysis-uncertain', decision: 'REVIEW',
      reasonCode: 'PARTICIPANT_EVIDENCE_MISSING', scopeAssessment: 'PARTICIPANT_CONSENT_REQUIRED' }] }
  };
  assert.equal(canRetrySmartImportForPolicy(input), true);
  for (const change of [
    { archived: true }, { grouped: true }, { sourceCurrent: false }, { latest: false }, { postExists: true },
    { event: { ...input.event, entityId: 'other' } },
    { event: { ...input.event, metadataJson: { state: 'RESERVED' } } },
    { result: { ...input.result, policyRetries: [{ policyVersion: 'v9' }] } },
    { result: { ...input.result, requestFingerprints: [{ promptVersion: 'v9' }] } },
    { reason: 'analysis-provider-network' },
    { result: { analysisDiagnostics: [{ ...input.result.analysisDiagnostics[0], decision: 'BLOCK' }] } }
  ]) assert.equal(canRetrySmartImportForPolicy({ ...input, ...change }), false);
});

test('records only fingerprints of the exact request before the provider call', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'secret-fixture', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  let fingerprint: any;
  const fetcher: typeof fetch = async (_url, init) => {
    const body = String(init?.body);
    const parsed = JSON.parse(body);
    const hash = (s: string) => createHash('sha256').update(s).digest('hex');
    assert.equal(fingerprint.requestSha256, hash(body));
    assert.equal(fingerprint.systemSha256, hash(parsed.messages[0].content));
    assert.doesNotMatch(JSON.stringify(fingerprint), /secret-fixture|private caption|data:image/);
    return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      decision: 'IMPORT', mediaCategory: 'PERSON_PHOTO', acceptedMediaIds: ['1'], rejectedMediaIds: [],
      reasonCode: 'ORDINARY', scopeAssessment: 'ORDINARY', confidence: .95, sourceLanguage: 'en',
      cleanedText: 'private caption', englishText: 'private caption', safetyFlags: [], safetyAssessment: 'SAFE'
    }) } }] });
  };
  await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('image')], 'private caption', ['1'], false, true, true,
    (value: any) => { fingerprint = value; });
  assert.ok(fingerprint);
});

test('does not call the provider when the fingerprint cannot be recorded', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  let called = false;
  const fetcher: typeof fetch = async () => { called = true; throw Error('unexpected provider call'); };
  await assert.rejects(new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('image')], 'caption', ['1'], false, true, true,
    async () => { throw Error('fingerprint unavailable'); }), /fingerprint unavailable/);
  assert.equal(called, false);
});
import assert from 'node:assert/strict';
import { smartImportAnalysisBranch, smartImportDecisionDiagnostic, smartImportValidationDiagnostic } from '../src/smart-import-diagnostics.js';
import type { ContentAnalysis } from '../src/content-policy/index.js';

const safe: ContentAnalysis = { decision: 'IMPORT', mediaCategory: 'PERSON_PHOTO', acceptedMediaIds: ['1'], rejectedMediaIds: [],
  reasonCode: 'ORDINARY_CONTENT', scopeAssessment: 'ORDINARY', confidence: .95, sourceLanguage: 'ru',
  cleanedText: 'private fixture', englishText: 'private translation', safetyFlags: [], safetyAssessment: 'SAFE' };

test('diagnostics retain decisions and branches without source or media', () => {
  assert.equal(smartImportAnalysisBranch(safe, false), 'batch-accepted');
  const review = { ...safe, decision: 'REVIEW' as const, safetyAssessment: 'UNCERTAIN' as const, safetyFlags: ['AGE_UNCONFIRMED' as const] };
  const branch = smartImportAnalysisBranch(review, false);
  assert.equal(branch, 'analysis-uncertain');
  const diagnostic = smartImportDecisionDiagnostic(review, branch, 0);
  assert.equal(diagnostic.decision, 'REVIEW');
  assert.deepEqual(diagnostic.safetyFlags, ['AGE_UNCONFIRMED']);
  assert.ok(!JSON.stringify(diagnostic).includes('private'));
  assert.equal(smartImportAnalysisBranch({ ...safe, scopeAssessment: 'UNCERTAIN' }, false), 'participant-consent-unconfirmed');
  assert.equal(smartImportAnalysisBranch({ ...safe, decision: 'BLOCK' }, false), 'semantic-block');
  assert.equal(smartImportAnalysisBranch({ ...safe, decision: 'SKIP' }, false), 'semantic-skip');
  assert.deepEqual(smartImportValidationDiagnostic('analysis-invalid-json', 0), { batch: 0, validation: 'INVALID', branch: 'analysis-invalid-json' });
  assert.equal(smartImportValidationDiagnostic('analysis-provider-network', 0).validation, 'NOT_COMPLETED');
});
