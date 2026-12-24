import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildContentPolicyPrompt, validateThematicAnalysis } from '../src/content-policy/index.js';
import { automaticPublicationDecision } from '../src/smart-import-publication.js';
import { scopeExamples, visualReviewExamples } from './fixtures/smart-import-scope-labels.js';
import { contentPolicyV3 } from '../src/content-policy/index.js';

test('prompt communicates the validator threshold without inflating confidence', () => {
  const prompt = buildContentPolicyPrompt();
  assert.ok(prompt.includes(`IMPORT requires confidence >= ${contentPolicyV3.minConfidence.toFixed(2)}`));
  assert.match(prompt, /never (?:raise|inflate|adjust) confidence/i);
});

test('fashion cues alone cannot establish intimate scope, including together', () => {
  const prompt = buildContentPolicyPrompt();
  assert.match(prompt, /even when combined, are insufficient on their own/i);
  assert.match(prompt, /concrete visible evidence of sexual activity or sexualized nudity/i);
});

test('prompt distinguishes ordinary fashion from genuinely intimate content without repeating age checks', () => {
  const prompt = buildContentPolicyPrompt();
  assert.match(prompt, /portraits and close crops, lingerie and swimwear, clothing adjustment, makeup, poses/);
  assert.match(prompt, /even when combined, are insufficient on their own/);
  assert.match(prompt, /Never infer identity, exact age or consent from appearance/);
  assert.match(prompt, /age that cannot be determined visually alone must not trigger AGE_UNCONFIRMED or REVIEW/);
  assert.match(prompt, /concrete visible evidence of sexual activity or sexualized nudity or explicit sex-focused staging/);
  assert.match(prompt, /reliable age, consent and rights evidence only when it applies to the depicted participant/);
  assert.match(prompt, /Channel-owner age confirmation and channel rights do not establish participant age or consent/);
  assert.match(prompt, /Block explicit pornography/);
  assert.doesNotMatch(prompt, /sexual focus on intimate body parts/);
  assert.doesNotMatch(prompt, /estimate exact age or infer adult\/minor status from appearance/);
});

test('ordinary fashion does not trigger visual age inference while participant safeguards remain scoped', () => {
  const prompt = buildContentPolicyPrompt();
  assert.match(prompt, /clothing, fashion framing and poses alone do not qualify/);
  assert.match(prompt, /Use UNCERTAIN only when concrete context prevents that classification/);
  assert.match(prompt, /concrete indicators of sexualized minors or confirmed safety violations/);
  assert.match(prompt, /Block explicit pornography/);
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
