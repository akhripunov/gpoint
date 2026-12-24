import test from 'node:test';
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
