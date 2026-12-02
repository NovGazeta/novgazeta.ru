import type { Article } from '@/lib/types';

/** Prefer updatedAt, else publishedAt. */
export function articleSitemapDate(article: Article): Date | undefined {
  const stamp = article.updatedAt ?? article.publishedAt;
  if (!stamp || Number.isNaN(stamp.getTime()) || stamp.getTime() <= 0) return undefined;
  return stamp;
}

export function toSitemapLastmod(date: Date | undefined): string | undefined {
  if (!date || Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

function keepLatest(map: Map<string, Date>, key: string, date: Date | undefined): void {
  if (!date) return;
  const prev = map.get(key);
  if (!prev || date.getTime() > prev.getTime()) {
    map.set(key, date);
  }
}

export type SitemapLastmodIndex = {
  /** Latest article activity per content language. */
  byLocale: Map<string, Date>;
  byAuthor: Map<string, Date>;
  byRubric: Map<string, Date>;
  byTag: Map<string, Date>;
  byYear: Map<string, Date>;
};

function scopedKey(language: string, slugOrYear: string | number): string {
  return `${language}::${slugOrYear}`;
}

/** Derive lastmod maps for taxonomy / archive / section URLs from the article corpus. */
export function buildSitemapLastmodIndex(articles: Article[]): SitemapLastmodIndex {
  const byLocale = new Map<string, Date>();
  const byAuthor = new Map<string, Date>();
  const byRubric = new Map<string, Date>();
  const byTag = new Map<string, Date>();
  const byYear = new Map<string, Date>();

  for (const article of articles) {
    const stamp = articleSitemapDate(article);
    if (!stamp) continue;
    const lang = article.language;

    keepLatest(byLocale, lang, stamp);
    keepLatest(byYear, scopedKey(lang, article.publishedAt.getFullYear()), stamp);
    keepLatest(byRubric, scopedKey(lang, article.rubric.slug), stamp);

    for (const author of article.authors?.length ? article.authors : [article.author]) {
      if (author?.slug) keepLatest(byAuthor, scopedKey(lang, author.slug), stamp);
    }
    for (const tag of article.tags || []) {
      if (tag?.slug) keepLatest(byTag, scopedKey(lang, tag.slug), stamp);
    }
  }

  return { byLocale, byAuthor, byRubric, byTag, byYear };
}

export function lastmodFromIndex(
  index: Map<string, Date>,
  language: string,
  slugOrYear: string | number
): string | undefined {
  return toSitemapLastmod(index.get(scopedKey(language, slugOrYear)));
}
