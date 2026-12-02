import { localeCodes as bilingualLocaleCodes } from '@/config/presets/bilingual';
import { localeCodes as ruLocaleCodes } from '@/config/presets/ru';
import { getDefaultLocale, usesLocalePrefix } from '@/lib/i18n';

const PASSTHROUGH_EXACT = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/rss.xml',
  '/llms.txt',
  '/404',
  '/favicon.ico',
  '/favicon.svg',
  '/site.webmanifest',
  '/browserconfig.xml',
  '/og-default.jpg',
]);

/**
 * Locale URL prefixes that may appear after switching presets (e.g. bilingual → RU-only).
 * Includes inactive locales so `/en/archive` still strips to `/archive` on a RU-only site.
 */
const KNOWN_LOCALE_PREFIXES = new Set<string>([...bilingualLocaleCodes, ...ruLocaleCodes]);

/**
 * Paths that must not be locale-rewritten (static assets, site metadata).
 */
export function shouldSkipLocaleRouting(pathname: string): boolean {
  if (!pathname || pathname === '/') return false;
  if (PASSTHROUGH_EXACT.has(pathname)) return true;
  if (pathname.startsWith('/_astro') || pathname.startsWith('/.')) return true;

  const last = pathname.split('/').pop() || '';
  // Public files: /i18n-runtime.js, images, fonts, etc.
  if (last.includes('.')) return true;
  return false;
}

/**
 * If the first path segment is a known locale code, return the bare public path.
 * `/en/archive` → `/archive`; `/ru` → `/`; otherwise `null`.
 */
export function stripKnownLocalePrefix(pathname: string): string | null {
  const segments = pathname.replace(/^\/+/, '').split('/').filter(Boolean);
  const first = segments[0]?.toLowerCase();
  if (!first || !KNOWN_LOCALE_PREFIXES.has(first)) return null;
  const rest = segments.slice(1);
  return rest.length ? `/${rest.join('/')}` : '/';
}

export type LocaleRoutingAction =
  { type: 'redirect'; location: string } | { type: 'rewrite'; location: string } | null;

/**
 * Monolingual sites: public URLs omit `/{locale}`; internally pages still live under `[locale]`.
 * - `/archive` → rewrite `/ru/archive`
 * - `/ru/archive` or legacy `/en/archive` → 301 `/archive`
 * Multilingual: no-op (bare paths keep soft LocaleRedirect).
 */
export function resolveLocaleRouting(pathname: string, search = ''): LocaleRoutingAction {
  if (usesLocalePrefix()) return null;
  if (shouldSkipLocaleRouting(pathname)) return null;

  const locale = getDefaultLocale();
  const prefix = `/${locale}`;
  const qs = search || '';

  const bare = stripKnownLocalePrefix(pathname);
  if (bare !== null) {
    return { type: 'redirect', location: `${bare}${qs}` };
  }

  // Always rewrite under the sole locale. Bare unknown paths like `/foo` would
  // otherwise match `pages/[locale]/index.astro` with locale="foo" and render
  // the homepage at 200.
  const internal = pathname === '/' ? prefix : `${prefix}${pathname}`;
  return { type: 'rewrite', location: `${internal}${qs}` };
}
