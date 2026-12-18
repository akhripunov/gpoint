import type { ContentAnalysis } from './content-policy/index.js';
import { preflightApproved } from './smart-import-queue.js';
import type { TelegramChannelPost } from './telegram-ingestion.js';
import { MisskeySensitiveDetectorProvider, safetyProviderFromEnv } from './safety-provider.js';
import type { SafetyClassification } from './content-safety-policy.js';

export const automaticImportEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.GPOINT_SMART_IMPORT_ENABLED === 'true' && env.GPOINT_SMART_IMPORT_AUTOPUBLISH_ENABLED === 'true';

/** The model's thematic decision never serves as independent safety evidence. */
export function automaticPublicationDecision(input: {
  enabled: boolean; analysis: ContentAnalysis; revisions: { job: { channelId: string; version: string; result: unknown }; message: TelegramChannelPost }[];
  safety: SafetyClassification[]; mediaCount: number; hasVideo: boolean;
}): 'PUBLISH'|'SKIP'|'BLOCK'|'REVIEW' {
  const { analysis } = input;
  if (analysis.decision === 'BLOCK' || analysis.safetyFlags.includes('SAFETY_VIOLATION')) return 'BLOCK';
  if (analysis.decision === 'SKIP') return 'SKIP';
  if (!input.enabled || analysis.decision !== 'IMPORT' || analysis.safetyFlags.length || !input.revisions.length
    || input.revisions.some(r => !preflightApproved(r.job, r.message)) || input.hasVideo
    || input.mediaCount < 1 || input.safety.length !== input.mediaCount) return 'REVIEW';
  if (input.safety.includes('EXPLICIT')) return 'BLOCK';
  return input.safety.every(s => s === 'SAFE' || s === 'SUGGESTIVE') ? 'PUBLISH' : 'REVIEW';
}

/** Only the existing independent image detector is supported for automatic safety evidence.
 * Sampled video frames cannot certify the complete original. */
export async function independentImageSafety(images: readonly Buffer[], env: NodeJS.ProcessEnv = process.env): Promise<SafetyClassification[]> {
  const uncertain = () => images.map(() => 'UNCERTAIN' as const);
  if (env.GPOINT_MISSKEY_PUBLICATION_ENABLED !== 'true') return uncertain();
  const provider = safetyProviderFromEnv(env);
  if (!(provider instanceof MisskeySensitiveDetectorProvider)) return uncertain();
  const results: SafetyClassification[] = [];
  for (let i = 0; i < images.length; i += 10) {
    const batch = await provider.classifyImages(images.slice(i, i + 10));
    results.push(...batch.map(r => r.classification));
  }
  return results.length === images.length ? results : uncertain();
}
