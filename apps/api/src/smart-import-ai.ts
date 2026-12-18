import { buildContentPolicyPrompt, validateThematicAnalysis, type ContentAnalysis } from './content-policy/index.js';

export function smartImportEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.GPOINT_SMART_IMPORT_ENABLED === 'true';
}
export function smartImportPilotScope(creatorId: string, chatId: string, env: NodeJS.ProcessEnv = process.env) {
  const includes = (list: string | undefined, id: string) => !!id && (list ?? '').split(',').map(s => s.trim()).filter(Boolean).includes(id);
  return smartImportEnabled(env) && includes(env.GPOINT_IMPORT_PILOT_CREATOR_IDS, creatorId) && includes(env.GPOINT_IMPORT_PILOT_CHAT_IDS, chatId);
}

/** One request per publication, including all album images or sampled video frames. */
export class SmartImportAnalyzer {
  constructor(private env: NodeJS.ProcessEnv = process.env, private fetcher: typeof fetch = fetch) {}
  async analyze(images: readonly Buffer[], sourceText: string, mediaIds: string[], video: boolean, ordinaryOnly = false): Promise<{ analysis: ContentAnalysis; costUsd: number }> {
    const { GPOINT_IMPORT_MODEL: model, GPOINT_IMPORT_PROVIDER: provider } = this.env;
    const key = this.env.GPOINT_IMPORT_OPENROUTER_KEY || this.env.OPENROUTER_API_KEY;
    if (!key || this.env.GPOINT_IMPORT_STRICT_ZDR_CONFIRMED !== 'true' || model !== 'deepseek/deepseek-v4.1-flash-1214'
      || !provider || !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,99}$/.test(provider)
      || !images.length || images.length > 12 || mediaIds.length !== images.length) throw Error('import AI unavailable');
    const response = await this.fetcher('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, max_tokens: 3000, response_format: { type: 'json_object' },
        provider: { only: [provider], zdr: true, data_collection: 'deny', allow_fallbacks: false, require_parameters: true },
        messages: [{ role: 'system', content: buildContentPolicyPrompt() + '\nAssess visible content and caption only. Rights, consent and age are verified separately. Do not infer identity or age. For video, frames are samples; never certify whole-video safety. Mark uncertainty conservatively.' + (ordinaryOnly ? '\nORDINARY IMAGES ONLY: review any romantic, sensual, intimate, sexually suggestive, nude, erotic or uncertain material; do not translate or approve it. Only ordinary non-intimate images can be IMPORT.' : '') },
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
