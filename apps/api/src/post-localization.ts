import { createHash } from 'node:crypto';

export function contentLanguage(header?: string) {
  return header?.toLowerCase().split(/[,;_-]/)[0].trim() === 'ru' ? 'ru' : 'en';
}

export function localizedPostCaption(p: any, language?: string) {
  const original = p.sanitizedText ?? p.caption ?? null;
  if (contentLanguage(language) !== 'en' || p.sourceLanguage === 'en') return original;
  const sourceHash = typeof p.sourceText === 'string' ? createHash('sha256').update(p.sourceText).digest('hex') : undefined;
  const translation = (p.translations ?? []).filter((t: any) => t.language === 'en'
    && t.provider !== 'fallback-untranslated' && typeof t.text === 'string' && t.text.trim()
    && (sourceHash === undefined || t.sourceHash === sourceHash))
    .sort((a: any, b: any) => new Date(b.updatedAt ?? b.createdAt ?? 0).getTime() - new Date(a.updatedAt ?? a.createdAt ?? 0).getTime())[0];
  return translation?.text ?? original;
}
