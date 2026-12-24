import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildContentPolicyPrompt, validateThematicAnalysis } from '../src/content-policy/index.js';
import { automaticPublicationDecision } from '../src/smart-import-publication.js';
import { scopeExamples, visualReviewExamples } from './fixtures/smart-import-scope-labels.js';

test('prompt states observable boundaries and retains safety and rights requirements', () => {
  const prompt = buildContentPolicyPrompt();
  assert.match(prompt, /makeup, clothing or posing alone do not establish sexualization/);
  assert.match(prompt, /minor sexualization require REVIEW or BLOCK/);
  assert.match(prompt, /consent, privacy and rights/);
  assert.match(prompt, /Block explicit pornography/);
});

test('ordinary fashion does not trigger visual age inference while participant safeguards remain scoped', () => {
  const prompt = buildContentPolicyPrompt();
  assert.match(prompt, /including fashion and lingerie fashion/);
  assert.match(prompt, /Do not estimate exact age or infer adult\/minor status from appearance/);
  assert.match(prompt, /Lack of visual age evidence alone must not set AGE_UNCONFIRMED or cause REVIEW for ordinary content/);
  assert.match(prompt, /Do not request or imply repeated account-owner age confirmation for each ordinary post/);
  assert.match(prompt, /using only reliable evidence that applies to the depicted participant/);
  assert.match(prompt, /Account-owner age confirmation and channel rights do not establish a depicted participant's age or consent/);
  assert.match(prompt, /Review when participant evidence required for this content is missing/);
  assert.match(prompt, /Concrete indicators of possible minor sexualization require REVIEW or BLOCK/);
});

test('labelled scope scenarios preserve publication gates', () => {
  for (const example of scopeExamples) {
    const analysis = validateThematicAnalysis({ decision: 'IMPORT', mediaCategory: 'PERSON_PHOTO', acceptedMediaIds: ['1'], rejectedMediaIds: [],
      reasonCode: 'TEST', scopeAssessment: example.scope, confidence: .95, sourceLanguage: 'und', cleanedText: '', englishText: '',
      safetyFlags: [], safetyAssessment: 'SAFE' }, { mediaIds: ['1'], sourceText: '' });
    const base = { enabled: true, authorized: true, safetyPolicyApproved: true, hasVideo: false, allMediaAccepted: true, analysis };
    assert.equal(automaticPublicationDecision(base), example.scope === 'ORDINARY' ? 'PUBLISH' : 'REVIEW', example.id);
    assert.equal(automaticPublicationDecision({ ...base, authorized: false }), 'REVIEW', example.id);
    assert.equal(automaticPublicationDecision({ ...base, analysis: { ...analysis, safetyFlags: ['AGE_UNCONFIRMED'] } }), 'REVIEW', example.id);
  }
});

test('local visual review references exist', async () => {
  for (const example of visualReviewExamples) await access(resolve(process.cwd(), '../../design/assets/creator-profile', example.file));
});
