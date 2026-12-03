/**
 * HTML CDN cache. Browser always revalidates (`max-age=0`); edge holds pages longer
 * in production. Search stays on a shorter TTL.
 */
export const HTML_CDN_S_MAXAGE_SECONDS = import.meta.env.PROD ? 300 : 60;
export const HTML_CDN_S_MAXAGE_SHORT_SECONDS = import.meta.env.PROD ? 60 : 30;

const HTML_CDN_SWR_SECONDS = import.meta.env.PROD ? 3600 : 600;
const HTML_CDN_SWR_SHORT_SECONDS = import.meta.env.PROD ? 600 : 120;

export const HTML_CDN_CACHE_CONTROL = `public, max-age=0, s-maxage=${HTML_CDN_S_MAXAGE_SECONDS}, stale-while-revalidate=${HTML_CDN_SWR_SECONDS}`;

export const HTML_CDN_CACHE_CONTROL_SHORT = `public, max-age=0, s-maxage=${HTML_CDN_S_MAXAGE_SHORT_SECONDS}, stale-while-revalidate=${HTML_CDN_SWR_SHORT_SECONDS}`;

/**
 * Breaking banner is rendered on every HTML page (including short-cached search).
 * Use the shortest CDN TTL so in-process banner data is never older than any page cache.
 */
export const BREAKING_BANNER_CACHE_SECONDS = Math.min(
  HTML_CDN_S_MAXAGE_SECONDS,
  HTML_CDN_S_MAXAGE_SHORT_SECONDS
);
