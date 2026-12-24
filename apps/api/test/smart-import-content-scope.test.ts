import test from 'node:test';
import assert from 'node:assert/strict';
import { contentPolicyV3, validateThematicAnalysis } from '../src/content-policy/index.js';
import { SmartImportAnalyzer } from '../src/smart-import-ai.js';
import { automaticPublicationDecision } from '../src/smart-import-publication.js';

const context = { mediaIds: ['1'], sourceText: 'Hello' };
const safe = { decision: 'IMPORT', mediaCategory: 'NON_PERSON_PHOTO', acceptedMediaIds: ['1'], rejectedMediaIds: [],
  reasonCode: 'ORDINARY_CONTENT', scopeAssessment: 'ORDINARY', confidence: .95, sourceLanguage: 'en', cleanedText: 'Hello', englishText: 'Hello',
  safetyFlags: [], safetyAssessment: 'SAFE' };
const publish = (analysis: ReturnType<typeof validateThematicAnalysis>) => automaticPublicationDecision({
  enabled: true, authorized: true, safetyPolicyApproved: true, hasVideo: false, allMediaAccepted: true, analysis
});
test('confidence threshold remains fail-closed at the policy boundary', () => {
  assert.equal(contentPolicyV3.minConfidence, .90);
  assert.throws(() => validateThematicAnalysis({ ...safe, confidence: .89 }, context), /unsafe import decision/);
  assert.equal(validateThematicAnalysis({ ...safe, confidence: .90 }, context).confidence, .90);
  assert.equal(validateThematicAnalysis({ ...safe, decision: 'REVIEW', confidence: .89 }, context).decision, 'REVIEW');
});
test('ordinary non-person photos and videos can be published with the same safety gates', () => {
  for (const mediaCategory of ['NON_PERSON_PHOTO', 'NON_PERSON_VIDEO']) {
    const analysis = validateThematicAnalysis({ ...safe, mediaCategory }, context);
    assert.equal(publish(analysis), 'PUBLISH');
    if (mediaCategory === 'NON_PERSON_VIDEO') {
      assert.equal(automaticPublicationDecision({ enabled: true, authorized: true, safetyPolicyApproved: true, hasVideo: true, allMediaAccepted: true, analysis }), 'REVIEW');
      assert.equal(automaticPublicationDecision({ enabled: true, authorized: true, safetyPolicyApproved: true, hasVideo: true, fullVideoSafetyVerified: true, allMediaAccepted: true, analysis }), 'PUBLISH');
    }
    assert.equal(publish({ ...analysis, safetyAssessment: 'UNCERTAIN', safetyFlags: ['AGE_UNCONFIRMED'] }), 'REVIEW');
    assert.equal(publish({ ...analysis, decision: 'BLOCK', safetyAssessment: 'BLOCKED' }), 'BLOCK');
  }
  assert.throws(() => validateThematicAnalysis({ ...safe, safetyFlags: ['AGE_UNCONFIRMED'] }, context));
  assert.throws(() => validateThematicAnalysis({ ...safe, mediaCategory: 'ADVERTISEMENT' }, context));
  for (const flag of ['AGE_UNCONFIRMED', 'CONSENT_UNCONFIRMED', 'RIGHTS_UNCONFIRMED', 'SAFETY_VIOLATION']) {
    assert.throws(() => validateThematicAnalysis({ ...safe, safetyFlags: [flag] }, context));
  }
});
test('ordinary media accepts descriptive reason codes without changing safety decisions', () => {
  const cases = [
    ['PERSON_PHOTO', 'PORTRAIT_PHOTO'], ['PERSON_VIDEO', 'FASHION_VIDEO'],
    ['NON_PERSON_PHOTO', 'FOOD_PHOTO'], ['NON_PERSON_PHOTO', 'NATURE_PHOTO'],
    ['NON_PERSON_VIDEO', 'CLOTHING_VIDEO'],
  ];
  for (const [mediaCategory, reasonCode] of cases) {
    const analysis = validateThematicAnalysis({ ...safe, mediaCategory, reasonCode }, context);
    assert.equal(analysis.reasonCode, reasonCode);
    assert.equal(publish(analysis), 'PUBLISH');
  }
});
test('publication uses structured scope and safety rather than diagnostic reason codes', () => {
  const analysis = validateThematicAnalysis({ ...safe, reasonCode: 'FOOD_PHOTO' }, context);
  const base = { enabled: true, authorized: true, safetyPolicyApproved: true, hasVideo: false, allMediaAccepted: true, analysis };
  assert.equal(automaticPublicationDecision(base), 'PUBLISH');
  assert.equal(automaticPublicationDecision({ ...base, analysis: { ...analysis, scopeAssessment: 'PARTICIPANT_CONSENT_REQUIRED' } }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...base, participantConsentConfirmed: true, analysis: { ...analysis, scopeAssessment: 'PARTICIPANT_CONSENT_REQUIRED' } }), 'PUBLISH');
  assert.equal(automaticPublicationDecision({ ...base, participantConsentConfirmed: true, analysis: { ...analysis, scopeAssessment: 'UNCERTAIN' } }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...base, analysis: { ...analysis, safetyFlags: ['AGE_UNCONFIRMED'] } }), 'REVIEW');
  const { scopeAssessment: _scope, ...missing } = safe;
  assert.throws(() => validateThematicAnalysis(missing, context));
  assert.throws(() => validateThematicAnalysis({ ...safe, scopeAssessment: 'INVALID' }, context));
  assert.equal(automaticPublicationDecision({ ...base, participantConsentConfirmed: true, analysis: { ...analysis, safetyAssessment: 'UNCERTAIN' } }), 'REVIEW');
  assert.equal(automaticPublicationDecision({ ...base, analysis: { ...analysis, decision: 'BLOCK', safetyAssessment: 'BLOCKED' } }), 'BLOCK');
});
test('analysis receives channel scope without sending or rechecking account age', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const prompt = body.messages[0].content as string;
    assert.match(prompt, /NON_PERSON_PHOTO/);
    assert.match(prompt, /Channel grant: public ordinary media, including fashion, lingerie or swimwear/);
    assert.match(prompt, /contains no participant age or consent attestation/i);
    assert.doesNotMatch(prompt, /Account age evidence/);
    assert.doesNotMatch(prompt, /SELF_ATTESTED|VERIFIED applies to the account holder/);
    assert.match(prompt, /concrete visible evidence of sexual activity or sexualized nudity or explicit sex-focused staging/);
    return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(safe) } }] });
  };
  const result = await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false, true, true);
  assert.equal(result.analysis.mediaCategory, 'NON_PERSON_PHOTO');
});

test('existing channel participant attestations are passed in scope without asking for re-confirmation', async () => {
  const env = { GPOINT_IMPORT_OPENROUTER_KEY: 'test', GPOINT_IMPORT_MODEL: 'deepseek/deepseek-v4.1-flash-1214',
    GPOINT_IMPORT_PROVIDER: 'test-provider', GPOINT_IMPORT_STRICT_ZDR_CONFIRMED: 'true' };
  const fetcher: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const prompt = body.messages[0].content as string;
    assert.match(prompt, /existing participant age and consent attestations apply within this connected channel scope/);
    assert.match(prompt, /Do not request new attestations or re-verify the channel owner/);
    assert.doesNotMatch(prompt, /Account age evidence/);
    return Response.json({ usage: { cost: .001 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(safe) } }] });
  };
  const result = await new SmartImportAnalyzer(env, fetcher).analyze([Buffer.from('fixture')], 'Hello', ['1'], false, false, false);
  assert.equal(result.analysis.decision, 'IMPORT');
});

test('account age evidence preserves self-attestation, verified status and rejection', async () => {
  const { smartImportAuthorEvidence } = await import('../src/smart-import-evidence.js');
  const now = new Date();
  let row: any = { sourceTenantId: 'gpoint-app-entry-age-v1', ageBand: 'adult', status: 'self_attested',
    method: 'self_attested', assertedAt: now, version: 1 };
  const db = { creatorOwner: { findMany: async () => [{ userId: 'owner' }] },
    gpointAgeAssurance: { findMany: async () => [row] } };
  assert.equal((await smartImportAuthorEvidence(db, 'creator', {})).ageEvidence, 'SELF_ATTESTED');
  row = { ...row, status: 'verified', method: 'document', verifiedAt: now };
  assert.equal((await smartImportAuthorEvidence(db, 'creator', {})).ageEvidence, 'VERIFIED');
  row = { ...row, method: 'self_attested' };
  assert.equal((await smartImportAuthorEvidence(db, 'creator', {})).ageEvidence, 'UNKNOWN');
  row = { ...row, status: 'rejected' };
  assert.equal((await smartImportAuthorEvidence(db, 'creator', {})).ageEvidence, 'UNKNOWN');
  assert.equal((await smartImportAuthorEvidence(db, 'creator', {})).adult, false);
});
