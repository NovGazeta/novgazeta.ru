import type { Article } from '@/lib/types';

/**
 * Rank candidate articles by shared rubric (+2) and overlapping tags (+1 each).
 * Excludes the current article; returns up to `limit` items.
 */
export function pickRelatedArticles(current: Article, candidates: Article[], limit = 3): Article[] {
  if (limit <= 0) return [];

  const tagSlugs = new Set(current.tags.map((t) => t.slug));

  return candidates
    .filter((a) => a.id !== current.id && a.slug !== current.slug)
    .map((article) => {
      let score = 0;
      if (article.rubric.slug === current.rubric.slug) score += 2;
      for (const tag of article.tags) {
        if (tagSlugs.has(tag.slug)) score += 1;
      }
      return { article, score, publishedAt: article.publishedAt.getTime() };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt)
    .slice(0, limit)
    .map((entry) => entry.article);
}

/**
 * Put the editorial `featured` item first when present on the page;
 * otherwise leave chronological order (newest first).
 */
export function orderHomeFeed(items: Article[]): Article[] {
  if (items.length <= 1) return items;

  const featuredIndex = items.findIndex((a) => a.featured);
  if (featuredIndex <= 0) return items;

  const ordered = items.slice();
  const [featured] = ordered.splice(featuredIndex, 1);
  ordered.unshift(featured);
  return ordered;
}
