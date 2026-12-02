import {
  PUBLIC_DONATE_URL,
  PUBLIC_EDITORIAL_EMAIL,
  PUBLIC_NEWSLETTER_URL,
  PUBLIC_SHOW_ARTICLE_SOURCE,
  PUBLIC_SITE_DESCRIPTION,
  PUBLIC_SITE_NAME,
  PUBLIC_SITE_URL,
  PUBLIC_TELEGRAM_URL,
} from 'astro:env/client';
import { sharedSiteConfig } from '@/config';
import { getDefaultLocale, getLocaleConfig, type LocaleCode } from '@/lib/i18n';
import { isLiveEmail, isLivePublicUrl } from '@/lib/liveUrl';
import pkg from '@/lib/pkg';

export { isLiveEmail, isLivePublicUrl } from '@/lib/liveUrl';
export {
  articleHref,
  homeHref,
  localeHref,
  requestPublicPathname,
  rewriteLocalePath,
  searchHref,
  toPublicPathname,
} from '@/lib/localePaths';

const FALLBACK_SITE_NAME = 'Astro Herald';
const FALLBACK_SITE_DESCRIPTION = 'Independent newspaper';

export function getSiteName(locale: LocaleCode = getDefaultLocale()): string {
  const fromEnv = PUBLIC_SITE_NAME?.trim();
  if (fromEnv) return fromEnv;

  const fromLocale = getLocaleConfig(locale).siteName?.trim();
  if (fromLocale) return fromLocale;

  const fromPkg = typeof pkg.title === 'string' ? pkg.title.trim() : '';
  if (fromPkg) return fromPkg;

  return FALLBACK_SITE_NAME;
}

/** True when masthead description is forced by env (not per-locale). */
export function hasSiteDescriptionOverride(): boolean {
  return Boolean(PUBLIC_SITE_DESCRIPTION?.trim());
}

/**
 * Masthead tagline (top-left).
 * `PUBLIC_SITE_DESCRIPTION` → locale `tagline` → `package.json` description → fallback.
 */
export function getSiteDescription(locale: LocaleCode = getDefaultLocale()): string {
  const fromEnv = PUBLIC_SITE_DESCRIPTION?.trim();
  if (fromEnv) return fromEnv;

  const fromLocale = getLocaleConfig(locale).tagline?.trim();
  if (fromLocale) return fromLocale;

  const fromPkg = typeof pkg.description === 'string' ? pkg.description.trim() : '';
  if (fromPkg) return fromPkg;

  return FALLBACK_SITE_DESCRIPTION;
}

/** Brand line for the header (uppercase site name). */
export function getBrandName(locale: LocaleCode = getDefaultLocale()): string {
  const cfg = getLocaleConfig(locale);
  return getSiteName(locale).toLocaleUpperCase(cfg.bcp47);
}

/** Join title segments and append the locale’s site brand once. */
export function formatPageTitle(
  locale: LocaleCode,
  ...parts: Array<string | null | undefined>
): string {
  const site = getSiteName(locale);
  const cleaned = parts
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean);

  if (cleaned.length === 0) return site;
  if (cleaned[cleaned.length - 1] === site) return cleaned.join(' — ');
  return [...cleaned, site].join(' — ');
}

/** Open Graph locale tag: `en-US` → `en_US`. */
export function toOgLocale(bcp47: string): string {
  return bcp47.replace(/-/g, '_');
}

export function getSiteUrl(): string {
  const configured = PUBLIC_SITE_URL?.trim();
  if (isLivePublicUrl(configured)) {
    return configured!.replace(/\/+$/, '');
  }
  return sharedSiteConfig.fallbackSiteUrl.replace(/\/+$/, '');
}

export function absoluteUrl(pathname: string): string {
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${getSiteUrl()}${path}`;
}

export function getEditorialEmail(): string {
  const value = PUBLIC_EDITORIAL_EMAIL?.trim() || sharedSiteConfig.editorialEmail?.trim() || '';
  return isLiveEmail(value) ? value : '';
}

export function getTelegramUrl(): string {
  const value = PUBLIC_TELEGRAM_URL?.trim() || sharedSiteConfig.telegramUrl?.trim() || '';
  return isLivePublicUrl(value) ? value.replace(/\/+$/, '') : '';
}

/** External payment / Boosty / Patreon link; empty when unset or placeholder. */
export function getDonateUrl(): string {
  const value = PUBLIC_DONATE_URL?.trim() || sharedSiteConfig.donateUrl?.trim() || '';
  return isLivePublicUrl(value) ? value : '';
}

/** External email digest signup; empty when unset or placeholder. */
export function getNewsletterUrl(): string {
  const value = PUBLIC_NEWSLETTER_URL?.trim() || sharedSiteConfig.newsletterUrl?.trim() || '';
  return isLivePublicUrl(value) ? value : '';
}

/** Prefer `PUBLIC_SHOW_ARTICLE_SOURCE` when set; else `sharedSiteConfig.showArticleSource`. */
export function showArticleSource(): boolean {
  if (typeof PUBLIC_SHOW_ARTICLE_SOURCE === 'boolean') {
    return PUBLIC_SHOW_ARTICLE_SOURCE;
  }
  return sharedSiteConfig.showArticleSource;
}
