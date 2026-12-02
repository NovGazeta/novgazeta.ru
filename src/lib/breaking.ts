import type { Article, Tag } from '@/lib/types';

const BREAKING_TAG_SLUGS = new Set(['srochno', 'breaking', 'urgent', 'срочно']);
const BREAKING_MAX_AGE_MS = 72 * 60 * 60 * 1000;

export function deriveBreaking(input: { breaking?: boolean; genre: string; tags: Tag[] }): boolean {
  if (input.breaking) return true;
  if (/срочн/i.test(input.genre || '')) return true;
  return input.tags.some((tag) => BREAKING_TAG_SLUGS.has(tag.slug) || /срочн/i.test(tag.name));
}

/** Newest breaking item still within the editorial window, if any. */
export function pickActiveBreaking(
  articles: Article[],
  now = Date.now(),
  maxAgeMs = BREAKING_MAX_AGE_MS
): Article | null {
  const candidates = articles
    .filter((article) => article.breaking)
    .filter((article) => now - article.publishedAt.getTime() <= maxAgeMs)
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());

  return candidates[0] ?? null;
}
