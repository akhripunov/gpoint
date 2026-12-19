export function localizedPostCaption(p: any, language: string) {
  const original = p.sanitizedText ?? p.caption ?? null;
  if (language !== 'en' || p.sourceLanguage === 'en') return original;
  const translation = (p.translations ?? []).filter((t: any) => t.language === 'en' && t.provider !== 'fallback-untranslated' && typeof t.text === 'string' && t.text.trim())
    .sort((a: any, b: any) => new Date(b.updatedAt ?? b.createdAt ?? 0).getTime() - new Date(a.updatedAt ?? a.createdAt ?? 0).getTime())[0];
  return translation?.text ?? original;
}
export function contentLanguage(header?: string) { return header?.toLowerCase().split(/[,;-]/)[0].trim() === 'ru' ? 'ru' : 'en'; }
