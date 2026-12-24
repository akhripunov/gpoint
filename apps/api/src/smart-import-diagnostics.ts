import type { ContentAnalysis } from './content-policy/index.js';
import { importVersion } from './smart-import-queue.js';
import type { TelegramChannelPost } from './telegram-ingestion.js';

/** JSONB may reorder object keys after ingestion. Reconstruct the legacy
 * Telegram photo field order and still require an exact stored SHA match. */
export function matchesStoredSmartImportVersion(message: TelegramChannelPost, version: string): boolean {
  if (importVersion(message) === version) return true;
  if (!message.photo?.length || message.video || message.document) return false;
  const reorder = <T>(items: readonly T[] | undefined, fields: readonly string[]): T[] | undefined =>
    items?.map(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const entries = Object.entries(item);
      const ordered = [...fields, ...entries.map(([key]) => key).filter(key => !fields.includes(key))];
      return Object.fromEntries(ordered.filter(key => Object.prototype.hasOwnProperty.call(item, key))
        .map(key => [key, (item as Record<string, unknown>)[key]])) as T;
    });
  const entityFields = ['offset', 'length', 'type', 'url', 'user', 'language', 'custom_emoji_id'];
  return importVersion({ ...message,
    photo: reorder(message.photo, ['file_id', 'file_unique_id', 'file_size', 'width', 'height']),
    entities: reorder(message.entities, entityFields),
    caption_entities: reorder(message.caption_entities, entityFields)
  }) === version;
}

type PolicyRetryInput = {
  jobId: string; state: string; reason: string | null; archived: boolean; grouped: boolean;
  sourceCurrent: boolean; latest: boolean; postExists: boolean; policyVersion: string;
  usage: unknown; result: unknown;
  event: { id: string; entityId: string | null; entityType: string | null; eventType: string; metadataJson: unknown } | null;
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** A new policy can re-evaluate one settled, single-post participant review.
 * The ordinary worker still performs every authorization, budget and safety check. */
export function canRetrySmartImportForPolicy(input: PolicyRetryInput): boolean {
  const { event, policyVersion } = input;
  const usage = record(input.usage), result = record(input.result);
  const diagnostics = Array.isArray(result.analysisDiagnostics) ? result.analysisDiagnostics : [];
  const last = record(diagnostics.at(-1));
  const meta = record(event?.metadataJson);
  const retries = Array.isArray(result.policyRetries) ? result.policyRetries : [];
  const fingerprints = Array.isArray(result.requestFingerprints) ? result.requestFingerprints : [];
  return Boolean(policyVersion && input.state === 'REVIEW' && input.reason === 'analysis-uncertain'
    && !input.archived && !input.grouped && input.sourceCurrent && input.latest && !input.postExists
    && usage.ledger === true && usage.attempted === true && typeof usage.eventId === 'string'
    && event?.id === usage.eventId && event.entityId === input.jobId
    && event.entityType === 'SMART_IMPORT_JOB' && event.eventType === 'SMART_IMPORT_AI_COST'
    && meta.state === 'SETTLED' && typeof meta.actual === 'number' && Number.isFinite(meta.actual) && meta.actual >= 0
    && last.validation === 'VALID' && last.branch === 'analysis-uncertain' && last.decision === 'REVIEW'
    && last.reasonCode === 'PARTICIPANT_EVIDENCE_MISSING' && last.scopeAssessment === 'PARTICIPANT_CONSENT_REQUIRED'
    && !retries.some(x => record(x).policyVersion === policyVersion)
    && !fingerprints.some(x => record(x).promptVersion === policyVersion));
}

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
