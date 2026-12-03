import pkg from '@/lib/pkg';

/** Shared settings that do not depend on UI language. */
export const sharedSiteConfig = {
  githubUrl: typeof pkg.repository === 'object' && pkg.repository && 'url' in pkg.repository
    ? String(pkg.repository.url).replace(/\.git$/i, '')
    : 'https://github.com/Saturnych/astro-newspaper',
  /** Used when `PUBLIC_SITE_URL` is unset or not a live public URL. */
  fallbackSiteUrl: 'https://novgazeta.ru',
  /** Fallbacks when matching `PUBLIC_*` env vars are unset. Prefer env. */
  editorialEmail: 'info@novgazeta.ru',
  telegramUrl: '',
  donateUrl: '',
  newsletterUrl: '',
  /** Fallback when `PUBLIC_SHOW_ARTICLE_SOURCE` is unset. */
  showArticleSource: false,
} as const;

/** Static pages served under the locale root (bodies in each locale file → `pages`). */
export const LOCALIZED_STATIC_PAGES = ['about', 'support'] as const;
