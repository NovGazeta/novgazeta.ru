import { getDefaultLocale, isLocaleCode, usesLocalePrefix, type LocaleCode } from '@/lib/i18n';
import type { Article } from '@/lib/types';

function withLocalePrefix(locale: string, ...segments: Array<string | number>): string {
  const parts = segments.map((part) => String(part).replace(/^\/+|\/+$/g, '')).filter(Boolean);
  if (!usesLocalePrefix()) {
    return parts.length ? `/${parts.join('/')}` : '/';
  }
  return parts.length ? `/${locale}/${parts.join('/')}` : `/${locale}`;
}

/** Public path for an article: `/articles/post-1` or `/en/articles/post-1`. */
export function articleHref(article: Pick<Article, 'language' | 'slug'>): string {
  return withLocalePrefix(article.language, 'articles', article.slug);
}

/** Home for a locale: `/`, `/page/2` or `/en`, `/en/page/2`. */
export function homeHref(locale: string, page = 1): string {
  if (page <= 1) return withLocalePrefix(locale);
  return withLocalePrefix(locale, 'page', page);
}

/** Search for a locale: `/search`, `/search/q` (or with locale prefix). */
export function searchHref(locale: string, phrase?: string, page = 1): string {
  const base = withLocalePrefix(locale, 'search');
  const q = (phrase || '').trim();
  if (!q) return base;
  const encoded = encodeURIComponent(q);
  if (page <= 1) return `${base}/${encoded}`;
  return `${base}/${encoded}/${page}`;
}

/** Locale-scoped section path: `/authors`, `/archive/2024` (or with locale prefix). */
export function localeHref(locale: string, ...segments: Array<string | number>): string {
  return withLocalePrefix(locale, ...segments);
}

/**
 * Strip the sole locale prefix from an internal pathname when URLs are prefixless.
 * `/ru/archive` → `/archive`; multilingual paths are returned unchanged.
 */
export function toPublicPathname(pathname: string): string {
  const raw = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : '/';
  if (usesLocalePrefix()) return path;

  const locale = getDefaultLocale();
  const prefix = `/${locale}`;
  if (path === prefix) return '/';
  if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length) || '/';
  return path;
}

/** Prefer middleware `publicPathname` (pre-rewrite), else normalize `url.pathname`. */
export function requestPublicPathname(url: URL, locals?: { publicPathname?: string }): string {
  if (locals?.publicPathname) return locals.publicPathname;
  return toPublicPathname(url.pathname);
}

/**
 * Map a pathname onto `targetLocale`.
 * - Multilingual: `/en/about` → `/ru/about`
 * - Monolingual: `/about` stays `/about` (no prefix)
 */
export function rewriteLocalePath(pathname: string, targetLocale: LocaleCode): string {
  const raw = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : '/';
  const segments = path.replace(/^\/+/, '').split('/').filter(Boolean);
  const first = segments[0]?.toLowerCase() || '';

  if (isLocaleCode(first)) {
    segments.shift();
  }

  return withLocalePrefix(targetLocale, ...segments);
}
