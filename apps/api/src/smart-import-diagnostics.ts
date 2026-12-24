import type { ContentAnalysis } from './content-policy/index.js';

/** Persist only validated enums and numeric values, never provider text or media. */
export function smartImportDecisionDiagnostic(analysis: ContentAnalysis, branch: string, batch: number) {
  return {
    batch, validation: 'VALID', branch,
    decision: analysis.decision, reasonCode: analysis.reasonCode,
    confidence: analysis.confidence, safetyAssessment: analysis.safetyAssessment,
    safetyFlags: [...analysis.safetyFlags], scopeAssessment: analysis.scopeAssessment
  };
}

export function smartImportValidationDiagnostic(code: string, batch: number) {
  const validationErrors = ['analysis-invalid-json', 'analysis-invalid-fields', 'analysis-invalid-media',
    'analysis-invalid-text', 'analysis-invalid-decision'];
  return { batch, validation: validationErrors.includes(code) ? 'INVALID' : 'NOT_COMPLETED', branch: code };
}

export function smartImportAnalysisBranch(part: ContentAnalysis, fullScope: boolean) {
  if (part.decision === 'BLOCK' || part.safetyAssessment === 'BLOCKED' || part.safetyFlags.includes('SAFETY_VIOLATION')) return 'semantic-block';
  if (part.decision === 'SKIP') return 'semantic-skip';
  if (part.decision === 'IMPORT' && (part.scopeAssessment === 'UNCERTAIN'
    || (!fullScope && part.scopeAssessment !== 'ORDINARY'))) return 'participant-consent-unconfirmed';
  if (part.decision !== 'IMPORT' || part.safetyAssessment !== 'SAFE' || part.safetyFlags.length
    || part.rejectedMediaIds.length) return 'analysis-uncertain';
  return 'batch-accepted';
}
