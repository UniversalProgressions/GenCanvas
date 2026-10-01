import { type Locale, type MessageKey, messages } from './messages';

const STORAGE_KEY = 'prompt-atlas.locale';

function initialLocale(): Locale {
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'zh' || stored === 'en') return stored;
  }
  return 'zh';
}

/**
 * Reactive locale. A `$state` object (rather than a `let`) so it can be
 * exported and mutated from here, which keeps `t()` reactive in components
 * without any store subscription boilerplate.
 */
export const i18n = $state({ locale: initialLocale() });

export function setLocale(locale: Locale): void {
  i18n.locale = locale;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, locale);
  }
}

/** Translate a message, substituting `{name}` placeholders. */
export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const template = messages[i18n.locale][key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export type { Locale, MessageKey };
