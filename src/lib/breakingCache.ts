import { pickActiveBreaking } from '@/lib/breaking';
import { BREAKING_BANNER_CACHE_SECONDS } from '@/lib/cacheHeaders';
import { getDataProvider } from '@/lib/db';
import type { Article } from '@/lib/types';

/** Shortest HTML CDN `s-maxage` (incl. search) so banner data is never older than a page cache. */
export const BREAKING_CACHE_TTL_MS = BREAKING_BANNER_CACHE_SECONDS * 1000;

type CacheEntry = {
  expiresAt: number;
  article: Article | null;
};

let entry: CacheEntry | null = null;

export function clearBreakingCache(): void {
  entry = null;
}

/**
 * Active breaking article with a short in-process TTL.
 * Avoids hitting the data provider on every SSR while HTML is CDN-cached.
 */
export async function getActiveBreakingArticle(now = Date.now()): Promise<Article | null> {
  if (entry && entry.expiresAt > now) {
    return entry.article;
  }

  try {
    const provider = getDataProvider();
    const latest = await provider.getLatestArticles(1, 24);
    const article = pickActiveBreaking(latest.items, now);
    entry = { expiresAt: now + BREAKING_CACHE_TTL_MS, article };
    return article;
  } catch (error) {
    // Resilient provider normally absorbs this; keep banner from crashing SSR.
    console.error('[breaking] skipped:', error);
    entry = { expiresAt: now + BREAKING_CACHE_TTL_MS, article: null };
    return null;
  }
}
