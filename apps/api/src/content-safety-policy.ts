export type SafetyClassification = 'SAFE' | 'SUGGESTIVE' | 'EROTIC' | 'EXPLICIT' | 'UNCERTAIN';

export type PublicationDecision = 'AUTO_PUBLISH' | 'PENDING_MODERATION' | 'BLOCKED';

/** Single policy boundary between detector output and publication/moderation. */
export function publicationDecision(classification: SafetyClassification): PublicationDecision {
  switch (classification) {
    case 'SAFE':
    case 'SUGGESTIVE':
      return 'AUTO_PUBLISH';
    case 'EXPLICIT':
      return 'BLOCKED';
    case 'EROTIC':
    case 'UNCERTAIN':
      return 'PENDING_MODERATION';
  }
}

export function manualApprovalAllowed(classification: SafetyClassification): boolean {
  return classification === 'SAFE' || classification === 'UNCERTAIN' || classification === 'SUGGESTIVE';
}

export function publicationStatus(classification: SafetyClassification, requiresReview: boolean): 'PUBLISHED' | 'PENDING' | 'PENDING_MODERATION' {
  if (classification === 'EXPLICIT') return 'PENDING_MODERATION';
  if (requiresReview) return 'PENDING';
  return publicationDecision(classification) === 'AUTO_PUBLISH' ? 'PUBLISHED' : 'PENDING_MODERATION';
}

/** Detector restoration cannot enable automatic publication without a separate opt-in. */
export function safetyPublicationStatus(classification: SafetyClassification, requiresReview: boolean,
  env: NodeJS.ProcessEnv = process.env): 'PUBLISHED' | 'PENDING' | 'PENDING_MODERATION' {
  if (env.GPOINT_SAFETY_PROVIDER === 'misskey-sensitive-detector' &&
      env.GPOINT_MISSKEY_PUBLICATION_ENABLED !== 'true') return 'PENDING_MODERATION';
  return publicationStatus(classification, requiresReview);
}
