import { getDefaultLocale, isLocaleCode, type LocaleCode } from '@/lib/i18n';
import { toSlug } from '@/lib/translit';

const DEFAULTS: Record<LocaleCode, { rubricName: string; authorName: string }> = {
  en: { rubricName: 'Society', authorName: 'Editorial' },
  ru: { rubricName: 'Общество', authorName: 'Редакция' },
};

function defaultsFor(language: string) {
  return DEFAULTS[isLocaleCode(language) ? language : getDefaultLocale()];
}

/** Fallback rubric label when frontmatter/DB has none. */
export function defaultRubricName(language: string): string {
  return defaultsFor(language).rubricName;
}

/** Fallback author byline when none are listed. */
export function defaultAuthorName(language: string): string {
  return defaultsFor(language).authorName;
}

export function defaultRubricSlug(language: string): string {
  return toSlug(defaultRubricName(language)) || 'society';
}

export function defaultAuthorSlug(language: string): string {
  return toSlug(defaultAuthorName(language)) || 'editorial';
}
