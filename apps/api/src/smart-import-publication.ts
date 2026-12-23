import type { ContentAnalysis } from './content-policy/index.js';

export const automaticImportEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.GPOINT_SMART_IMPORT_ENABLED === 'true' && env.GPOINT_IMPORT_SCOPE === 'consented-channels-v1' && env.GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED === 'true';

/** Thematic eligibility and the separately approved safety policy are both required. */
export function automaticPublicationDecision(input: {
  enabled: boolean; analysis: ContentAnalysis; authorized: boolean;
  safetyPolicyApproved: boolean; participantConsentConfirmed?: boolean; hasVideo: boolean; fullVideoSafetyVerified?: boolean; allMediaAccepted: boolean;
}): 'PUBLISH'|'SKIP'|'BLOCK'|'REVIEW' {
  const { analysis } = input;
  if (analysis.decision === 'BLOCK' || analysis.safetyFlags.includes('SAFETY_VIOLATION')) return 'BLOCK';
  if (analysis.safetyAssessment === 'BLOCKED') return 'BLOCK';
  if (analysis.decision === 'SKIP') return 'SKIP';
  if (!input.enabled || !input.authorized || !input.safetyPolicyApproved || analysis.safetyAssessment !== 'SAFE' || analysis.decision !== 'IMPORT'
    || analysis.safetyFlags.length || (analysis.scopeAssessment !== 'ORDINARY'
      && !(analysis.scopeAssessment === 'PARTICIPANT_CONSENT_REQUIRED' && input.participantConsentConfirmed)) || (input.hasVideo && !input.fullVideoSafetyVerified) || !input.allMediaAccepted) return 'REVIEW';
  return 'PUBLISH';
}
