import { SUPPORTED_APP_LANGUAGES, type AppLanguage } from "../../../../packages/contracts/src/index.js";
import en from "./en.json" with { type: "json" };
import ru from "./ru.json" with { type: "json" };

// Register additional dictionaries here to enable manual and Telegram detection.
export const dictionaries: Record<string, Record<string, string>> = { en, ru };
export type { AppLanguage };
export type LanguagePreference = AppLanguage | null;
export const supportedLanguages = SUPPORTED_APP_LANGUAGES;
function isSupported(value: unknown): value is AppLanguage {
  return typeof value === "string" && supportedLanguages.some(language => language === value);
}
function primaryLanguage(value: unknown): string | null {
  return typeof value === "string" ? value.toLowerCase().split(/[-_]/)[0] : null;
}
function deviceLanguage(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.language;
}
export function resolveLanguage(preference: unknown, telegramCode: unknown, deviceCode: unknown = deviceLanguage()): AppLanguage {
  if (isSupported(preference)) return preference;
  const telegram = primaryLanguage(telegramCode);
  const device = primaryLanguage(deviceCode);
  // English on either side resolves the supported Russian/English disagreement.
  if ((telegram === "ru" && device === "en") || (telegram === "en" && device === "ru")) return "en";
  return isSupported(telegram) ? telegram : "en";
}
let current: AppLanguage = resolveLanguage(null, typeof window === "undefined" ? null : (window as any).Telegram?.WebApp?.initDataUnsafe?.user?.language_code);
export function setLanguage(language: AppLanguage) {
  current = language;
  if (typeof document !== "undefined") document.documentElement.lang = language;
}
export function getLanguage() { return current; }
export function translateFor(language: AppLanguage, key: string, values?: Record<string, string | number>) {
  const template = dictionaries[language][key] ?? dictionaries.en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) => values?.[name] === undefined ? match : String(values[name]));
}
export function tr(key: string, values?: Record<string, string | number>) {
  return translateFor(current, key, values);
}
export function formatNumber(value: number) { return new Intl.NumberFormat(current).format(value); }
export function formatDate(value: Date, options: Intl.DateTimeFormatOptions) { return new Intl.DateTimeFormat(current, options).format(value); }
export function plural(count: number, forms: Partial<Record<Intl.LDMLPluralRule, string>> & { other: string }) {
  return tr(forms[new Intl.PluralRules(current).select(count)] ?? forms.other, { count: formatNumber(count) });
}
