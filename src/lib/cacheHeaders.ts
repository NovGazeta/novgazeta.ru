/** Browser always revalidates; CDN holds HTML briefly for news freshness. */
export const HTML_CDN_S_MAXAGE_SECONDS = 60;
export const HTML_CDN_S_MAXAGE_SHORT_SECONDS = 30;

export const HTML_CDN_CACHE_CONTROL = `public, max-age=0, s-maxage=${HTML_CDN_S_MAXAGE_SECONDS}, stale-while-revalidate=600`;

export const HTML_CDN_CACHE_CONTROL_SHORT = `public, max-age=0, s-maxage=${HTML_CDN_S_MAXAGE_SHORT_SECONDS}, stale-while-revalidate=120`;

/**
 * Breaking banner is rendered on every HTML page (including short-cached search).
 * Use the shortest CDN TTL so in-process banner data is never older than any page cache.
 */
export const BREAKING_BANNER_CACHE_SECONDS = Math.min(
  HTML_CDN_S_MAXAGE_SECONDS,
  HTML_CDN_S_MAXAGE_SHORT_SECONDS
);
