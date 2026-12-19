import { buildContentPolicyPrompt, validateThematicAnalysis, type ContentAnalysis } from './content-policy/index.js';

export function smartImportEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_SMART_IMPORT_ENABLED === 'true' && env.GPOINT_IMPORT_SCOPE === 'consented-channels-v1';
}
/** Routing is global; authorization is checked against the live channel grant. */
export function smartImportScope(env: NodeJS.ProcessEnv = process.env) {
  return smartImportEnabled(env);
}

/** One request per publication, including all album images or sampled video frames. */
export class SmartImportAnalyzer {
  constructor(private env: NodeJS.ProcessEnv = process.env, private fetcher: typeof fetch = fetch) {}
  async analyze(images: readonly Buffer[], sourceText: string, mediaIds: string[], video: boolean, ordinaryOnly = false, broadChannelRights = false): Promise<{ analysis: ContentAnalysis; costUsd: number }> {
    const { GPOINT_IMPORT_MODEL: model, GPOINT_IMPORT_PROVIDER: provider } = this.env;
    const key = this.env.GPOINT_IMPORT_OPENROUTER_KEY || this.env.OPENROUTER_API_KEY;
    if (!key || this.env.GPOINT_IMPORT_STRICT_ZDR_CONFIRMED !== 'true' || model !== 'deepseek/deepseek-v4.1-flash-1214'
      || !provider || !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,99}$/.test(provider)
      || (!images.length && !sourceText.trim()) || images.length > 12 || mediaIds.length !== images.length) throw Error('import AI unavailable');
    const response = await this.fetcher('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 3000, response_format: { type: 'json_object' },
        provider: { only: [provider], zdr: true, data_collection: 'deny', allow_fallbacks: false, require_parameters: true },
        messages: [{ role: 'system', content: buildContentPolicyPrompt() + '\nAssess visible content and caption only. The connected channel owner declares rights to its content. No separate participant confirmation is required for ordinary creator posts. Mark REVIEW for concrete privacy, consent, age or rights concerns. Do not infer identity or age from appearance. For video, assess the supplied frames only; the importer checks complete frame coverage separately. Mark uncertainty conservatively.' + (ordinaryOnly ? '\nORDINARY CONTENT ONLY: ordinary non-intimate content may be IMPORT, including non-explicit fashion, swimwear and dance. For every ordinary IMPORT set reasonCode to ORDINARY_CONTENT. If intimate, nude, depicting sexual activity or uncertain about intimacy, use REVIEW and CONSENT_UNCONFIRMED; never infer participant consent or age. Explicit pornography must be BLOCK. Do not translate non-imports.' + (broadChannelRights ? ' Non-nude, non-intimate and non-explicit adult creator imagery, including lingerie fashion, sensual poses and dances, may be ORDINARY_CONTENT if otherwise authorized and safe. Sexual attractiveness alone is not a reason to REVIEW. If any participant age, consent, privacy or rights is uncertain, REVIEW.' : ' Historical ordinary-images-only scope: do not extend eligibility to sensual or erotic imagery beyond ordinary fashion, swimwear and dance.') : '') },
          { role: 'user', content: [{ type: 'text', text: JSON.stringify({ sourceText, mediaIds, video }) },
            ...images.map(bytes => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + bytes.toString('base64') } }))] }] })
    });
    if (!response.ok) throw Error('import AI unavailable');
    const body = await response.json() as any;
    const choice = body.choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal || typeof choice.message?.content !== 'string') throw Error('incomplete import AI response');
    const costUsd = body.usage?.cost;
    if (typeof costUsd !== 'number' || !Number.isFinite(costUsd) || costUsd < 0) throw Error('import AI cost unknown');
    return { analysis: validateThematicAnalysis(JSON.parse(choice.message.content), { mediaIds, sourceText }), costUsd };
  }
}
