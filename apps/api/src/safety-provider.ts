import type { ContentSafetyProvider } from './telegram-ingestion.js';
import type { SafetyClassification } from './content-safety-policy.js';
import sharp from 'sharp';

const classifications = new Set<SafetyClassification>(['SAFE', 'SUGGESTIVE', 'EROTIC', 'EXPLICIT', 'UNCERTAIN']);
export class UnconfiguredSafetyProvider implements ContentSafetyProvider { async classify(_input: { text: string; mimeTypes: string[] }) { return { classification: 'UNCERTAIN' as const, reason: 'real safety provider is not configured' }; } }
export class HttpSafetyProvider implements ContentSafetyProvider {
  constructor(private readonly endpoint: string, private readonly secret?: string, private readonly timeoutMs = 10000) {}
  async classify(input: { text: string; mimeTypes: string[] }) { const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.timeoutMs); try { const response = await fetch(this.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...(this.secret ? { authorization: `Bearer ${this.secret}` } : {}) }, body: JSON.stringify(input), signal: controller.signal }); if (!response.ok) throw new Error(`safety provider ${response.status}`); const body = await response.json() as { classification?: string; reason?: string; confidence?: number }; if (!body.classification || !classifications.has(body.classification as SafetyClassification)) throw new Error('malformed safety response'); if (typeof body.confidence === 'number' && body.confidence < 0.8) return { classification: 'UNCERTAIN' as const, reason: 'safety provider confidence below threshold' }; return { classification: body.classification as SafetyClassification, reason: body.reason ?? 'external safety provider' }; } catch { return { classification: 'UNCERTAIN' as const, reason: 'safety provider unavailable or malformed' }; } finally { clearTimeout(timer); } }
}
export class MisskeySensitiveDetectorProvider implements ContentSafetyProvider {
  constructor(private readonly endpoint: string, private readonly apiKey?: string, private readonly timeoutMs = 60_000) {}
  async classify(input: { text: string; mimeTypes: string[]; imageBytes?: Buffer }) {
    if (!input.imageBytes || !input.mimeTypes.some(x => x.startsWith('image/'))) return this.uncertain();
    return (await this.classifyImages([input.imageBytes]))[0];
  }

  private uncertain() {
    return { classification: 'UNCERTAIN' as const, reason: 'sensitive-detector unavailable or malformed', provider: 'misskey-sensitive-detector', failureReason: 'provider_unavailable' as const };
  }

  /** Ordered image evidence only. A batch never authorizes a video publication. */
  async classifyImages(images: readonly Buffer[]) {
    if (images.length < 1 || images.length > 10) return images.map(() => this.uncertain());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const form = new FormData();
      for (let i = 0; i < images.length; i++) {
        const normalized = await sharp(images[i], { limitInputPixels: 40_000_000 }).rotate().resize(299, 299, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } }).png().toBuffer();
        form.append('image' + i, new File([new Uint8Array(normalized).slice()], 'image.png', { type: 'image/png' }));
      }
      const response = await fetch(this.endpoint.replace(/\/$/, '') + '/v1/detect-images', { method: 'POST', headers: this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}, body: form, signal: controller.signal, redirect: 'error' });
      if (!response.ok) throw new Error('detector unavailable');
      const body = await response.json() as { success?: boolean; result?: { results?: Array<{ success?: boolean; predictions?: Array<{ className?: string; probability?: number }> | Record<string, number>; error?: unknown }> }; results?: Array<{ success?: boolean; predictions?: Array<{ className?: string; probability?: number }> | Record<string, number>; error?: unknown }> };
      const results = body.result?.results ?? body.results;
      if (body.success !== true || !Array.isArray(results) || results.length !== images.length) throw new Error('incomplete batch');
      const labels: Record<string, SafetyClassification> = { neutral: 'SAFE', sexy: 'SUGGESTIVE', porn: 'EXPLICIT', hentai: 'EXPLICIT' };
      return results.map(result => {
        if (!result || result.success !== true || result.error || !result.predictions) return this.uncertain();
        const predictions = Array.isArray(result.predictions)
          ? result.predictions.map(item => [typeof item?.className === 'string' ? item.className.toLowerCase() : '', item?.probability] as const)
          : Object.entries(result.predictions).map(([label, probability]) => [label.toLowerCase(), probability] as const);
        if (!predictions.length || predictions.some(([label, probability]) => !label || typeof probability !== 'number' || !Number.isFinite(probability) || probability < 0 || probability > 1)) return this.uncertain();
        const max = predictions.reduce((a, b) => a[1]! >= b[1]! ? a : b);
        if (predictions.filter(([, probability]) => probability === max[1]).length !== 1) return this.uncertain();
        const classification = Object.hasOwn(labels, max[0]) ? labels[max[0]] : 'UNCERTAIN' as const;
        if (max[1]! < 0.8) return this.uncertain();
        return { classification, reason: 'detector:' + max[0], confidence: max[1], provider: 'misskey-sensitive-detector' };
      });
    } catch { return images.map(() => this.uncertain()); }
    finally { clearTimeout(timer); }
  }
}
export function safetyProviderFromEnv(env: NodeJS.ProcessEnv = process.env): ContentSafetyProvider { const timeout = Number(env.GPOINT_SAFETY_TIMEOUT_MS); const boundedTimeout = Number.isFinite(timeout) && timeout >= 1000 && timeout <= 120000 ? timeout : 60_000; if (env.GPOINT_SAFETY_PROVIDER === 'misskey-sensitive-detector' && env.GPOINT_MISSKEY_ENABLED !== 'true') return new UnconfiguredSafetyProvider(); if (env.GPOINT_SAFETY_PROVIDER === 'misskey-sensitive-detector' && env.GPOINT_SAFETY_URL) return new MisskeySensitiveDetectorProvider(env.GPOINT_SAFETY_URL, env.GPOINT_SAFETY_API_KEY, boundedTimeout); return env.GPOINT_SAFETY_URL ? new HttpSafetyProvider(env.GPOINT_SAFETY_URL, env.GPOINT_SAFETY_API_KEY, boundedTimeout) : new UnconfiguredSafetyProvider(); }
