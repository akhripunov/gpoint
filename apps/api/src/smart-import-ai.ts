import { buildContentPolicyPrompt, validateThematicAnalysis, type ContentAnalysis } from './content-policy/index.js';

/** Safe diagnostic codes only. Provider bodies and credentials must never be stored. */
export class SmartImportAnalysisError extends Error {
  constructor(readonly code: 'analysis-provider-network' | `analysis-provider-http-${number}`
    | 'analysis-provider-incomplete' | 'analysis-cost-unknown' | 'analysis-invalid-json'
    | 'analysis-invalid-fields' | 'analysis-invalid-media' | 'analysis-invalid-text' | 'analysis-invalid-decision',
    readonly costUsd?: number) {
    super(code);
  }
}

export function smartImportEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_SMART_IMPORT_ENABLED === 'true' && env.GPOINT_IMPORT_SCOPE === 'consented-channels-v1';
}
/** Routing is global; authorization is checked against the live channel grant. */
export function smartImportScope(env: NodeJS.ProcessEnv = process.env) {
  return smartImportEnabled(env);
}

/** One request per publication, including all album images or sampled video frames. */
export type AuthorAgeEvidence = 'SELF_ATTESTED'|'VERIFIED'|'UNKNOWN';

export class SmartImportAnalyzer {
  constructor(private env: NodeJS.ProcessEnv = process.env, private fetcher: typeof fetch = fetch) {}
  async analyze(images: readonly Buffer[], sourceText: string, mediaIds: string[], video: boolean, ordinaryOnly = false, broadChannelRights = false, authorAgeEvidence: AuthorAgeEvidence = 'UNKNOWN'): Promise<{ analysis: ContentAnalysis; costUsd: number }> {
    const { GPOINT_IMPORT_MODEL: model, GPOINT_IMPORT_PROVIDER: provider } = this.env;
    const key = this.env.GPOINT_IMPORT_OPENROUTER_KEY || this.env.OPENROUTER_API_KEY;
    if (!key || this.env.GPOINT_IMPORT_STRICT_ZDR_CONFIRMED !== 'true' || model !== 'deepseek/deepseek-v4.1-flash-1214'
      || !provider || !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,99}$/.test(provider)
      || !images.length || images.length > 12 || mediaIds.length !== images.length) throw Error('import AI unavailable');
    let response: Response;
    try { response = await this.fetcher('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 3000, response_format: { type: 'json_object' },
        provider: { only: [provider], zdr: true, data_collection: 'deny', allow_fallbacks: false, require_parameters: true },
        messages: [{ role: 'system', content: buildContentPolicyPrompt() + '\n' + [
          'Assess the supplied media and caption. Treat channel ownership of the content as a business expectation, never as proof of the identity or age of anyone depicted.',
          'Account age evidence: ' + authorAgeEvidence + '. Self-attestation is an account declaration and does not verify age or identify a depicted person. VERIFIED applies to the account holder only.',
          'Ordinary non-sexual food, clothing, nature, travel, objects and everyday scenes are eligible when otherwise safe and authorized. Use NON_PERSON_PHOTO or NON_PERSON_VIDEO only when no people are depicted; for an eligible IMPORT in either category set reasonCode to ORDINARY_CONTENT.',
          'For ordinary non-sexual photos of people, age is not relevant unless there are concrete minor-risk indicators or other safety concerns. Lack of proof of the subject’s age alone does not require AGE_UNCONFIRMED. Never infer identity or age from appearance.',
          'For sexualized or intimate content, uncertainty about age, consent, privacy or rights requires REVIEW. Concrete minor-risk indicators require REVIEW or BLOCK under the safety policy. Explicit pornography must be BLOCK. Never use account age or channel ownership as proof of a subject’s age or consent.',
          'For video assess supplied frames only; the importer checks complete frame coverage separately. Mark uncertainty conservatively.',
          ...(ordinaryOnly ? [
            'ORDINARY CONTENT ONLY: ordinary non-intimate media may be IMPORT. For every ordinary IMPORT set reasonCode to ORDINARY_CONTENT. If intimate, nude, depicting sexual activity or uncertain about intimacy, use REVIEW and CONSENT_UNCONFIRMED. Do not translate non-imports.',
            broadChannelRights
              ? 'Non-nude, non-intimate and non-explicit adult creator imagery, including lingerie fashion, sensual poses and dances, may be ORDINARY_CONTENT if otherwise authorized and safe. Sexual attractiveness alone is not a reason to REVIEW. If participant age is relevant and uncertain, or consent, privacy or rights are uncertain, REVIEW.'
              : 'Historical ordinary-images-only scope: do not extend eligibility to sensual or erotic imagery beyond ordinary fashion, swimwear and dance.'
          ] : [])
        ].join('\n') },
          { role: 'user', content: [{ type: 'text', text: JSON.stringify({ sourceText, mediaIds, video }) },
            ...images.map(bytes => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + bytes.toString('base64') } }))] }] })
    }); } catch { throw new SmartImportAnalysisError('analysis-provider-network'); }
    if (!response.ok) throw new SmartImportAnalysisError(`analysis-provider-http-${response.status}`);
    let body: any;
    try { body = await response.json(); } catch { throw new SmartImportAnalysisError('analysis-provider-incomplete'); }
    const choice = body?.choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal || typeof choice.message?.content !== 'string') throw new SmartImportAnalysisError('analysis-provider-incomplete');
    const costUsd = body.usage?.cost;
    if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd < 0) throw new SmartImportAnalysisError('analysis-cost-unknown');
    let value: unknown;
    try { value = JSON.parse(choice.message.content); } catch { throw new SmartImportAnalysisError('analysis-invalid-json', costUsd); }
    try { return { analysis: validateThematicAnalysis(value, { mediaIds, sourceText }), costUsd }; }
    catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'invalid media partition') throw new SmartImportAnalysisError('analysis-invalid-media', costUsd);
      if (code === 'invented author text') throw new SmartImportAnalysisError('analysis-invalid-text', costUsd);
      if (code === 'unsafe import decision') throw new SmartImportAnalysisError('analysis-invalid-decision', costUsd);
      throw new SmartImportAnalysisError('analysis-invalid-fields', costUsd);
    }
  }
}
