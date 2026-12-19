import { useDisplayPrefsStore } from '@/stores/displayPrefsStore';
import { getCountryByCode } from '@/config/registry';
import { en, LANGUAGES, type MessageKey } from './messages';

export { LANGUAGES, type MessageKey } from './messages';

/** The languages a country page offers, English first; from `languages` in its config (TC11) */
export function languagesFor(country: string | null | undefined): string[] {
  const configured =
    (getCountryByCode(country) as { languages?: string[] } | null)?.languages ?? [];
  return ['en', ...configured.filter(code => code !== 'en' && code in LANGUAGES)];
}

/** The text for a key in a language, falling back to English; `{name}` placeholders are filled from `vars` */
export function translate(
  language: string,
  key: MessageKey,
  vars?: Record<string, string | number>
): string {
  const text = LANGUAGES[language]?.messages[key] ?? en[key];
  return vars ? text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? `{${name}}`)) : text;
}

/** For code outside React */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(useDisplayPrefsStore.getState().language, key, vars);
}

/** The translate function for the language in use, re-rendering the caller when it changes */
export function useT(): (key: MessageKey, vars?: Record<string, string | number>) => string {
  const language = useDisplayPrefsStore(state => state.language);
  return (key, vars) => translate(language, key, vars);
}
