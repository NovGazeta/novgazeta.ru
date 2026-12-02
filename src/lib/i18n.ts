import { LOCALIZED_STATIC_PAGES, localeCodes, locales, type LocaleCode } from '@/config';

export type { LocaleCode };
export const LOCALE_STORAGE_KEY = 'astronews-locale';

export function isLocaleCode(value: string | null | undefined): value is LocaleCode {
  return !!value && (localeCodes as readonly string[]).includes(value);
}

export function getDefaultLocale(): LocaleCode {
  return localeCodes[0];
}

/** True when more than one locale is configured in `localeCodes`. */
export function isMultilingual(): boolean {
  return localeCodes.length > 1;
}

/** Public URLs include `/{locale}` only when more than one locale is enabled. */
export function usesLocalePrefix(): boolean {
  return isMultilingual();
}

export function getLocaleConfig(locale: LocaleCode = getDefaultLocale()) {
  return locales[locale] ?? locales[getDefaultLocale()];
}

/** Map BCP-47 / browser language tag to a configured locale. */
export function matchLocale(languageTag: string | null | undefined): LocaleCode | null {
  if (!languageTag) return null;
  const normalized = languageTag.trim().toLowerCase().replace('_', '-');
  if (!normalized) return null;

  const exact = localeCodes.find((code) => code === normalized);
  if (exact) return exact;

  const base = normalized.split('-')[0] || '';
  return localeCodes.find((code) => code === base) ?? null;
}

/**
 * Resolve UI locale:
 * 1) stored preference (localStorage)
 * 2) first matching browser language
 * 3) first locale in config
 */
export function resolveLocale(options?: {
  stored?: string | null;
  browserLanguages?: readonly string[] | null;
}): LocaleCode {
  if (isLocaleCode(options?.stored)) {
    return options.stored;
  }

  const browserLanguages = options?.browserLanguages ?? [];
  for (const tag of browserLanguages) {
    const matched = matchLocale(tag);
    if (matched) return matched;
  }

  return getDefaultLocale();
}

export function t(locale: LocaleCode, key: string): string {
  const dict = getLocaleConfig(locale).ui;
  return dict[key] ?? getLocaleConfig(getDefaultLocale()).ui[key] ?? key;
}

/** Format a count with UI plural keys `{prefix}.one|few|many|other` containing `{n}`. */
export function formatUiPlural(locale: LocaleCode, keyPrefix: string, n: number): string {
  const bcp47 = getLocaleConfig(locale).bcp47;
  const category = new Intl.PluralRules(bcp47).select(n);
  const template = t(locale, `${keyPrefix}.${category}`) || t(locale, `${keyPrefix}.other`);
  return template.replaceAll('{n}', String(n));
}

export function formatMonthLong(locale: LocaleCode, monthIndex: number): string {
  const raw = new Intl.DateTimeFormat(getLocaleConfig(locale).bcp47, {
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2020, monthIndex, 1)));
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function formatDayMonthUtc(locale: LocaleCode, dateInput: Date | string): string {
  return new Intl.DateTimeFormat(getLocaleConfig(locale).bcp47, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(dateInput));
}

/** Long calendar date (day + month + year) in the locale, UTC calendar day. */
export function formatDateLong(locale: LocaleCode, dateInput: Date | string): string {
  return new Intl.DateTimeFormat(getLocaleConfig(locale).bcp47, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(dateInput));
}

export function fillUiTemplate(
  locale: LocaleCode,
  key: string,
  vars: Record<string, string | number>
): string {
  return t(locale, key).replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  );
}

/** Payload embedded for the client i18n runtime. */
export function buildI18nClientPayload() {
  return {
    storageKey: LOCALE_STORAGE_KEY,
    defaultLocale: getDefaultLocale(),
    localeCodes: [...localeCodes],
    localizedStaticPages: [...LOCALIZED_STATIC_PAGES],
    prefixLocale: usesLocalePrefix(),
    locales: Object.fromEntries(
      localeCodes.map((code) => {
        const cfg = getLocaleConfig(code);
        return [
          code,
          {
            htmlLang: cfg.htmlLang,
            bcp47: cfg.bcp47,
            siteName: cfg.siteName,
            shortName: cfg.shortName,
            tagline: cfg.tagline,
            footerTagline: cfg.footerTagline,
            brandName: cfg.siteName.toLocaleUpperCase(cfg.bcp47),
            ui: cfg.ui,
          },
        ];
      })
    ),
  };
}
