import { markDbDegraded } from '@/lib/dbHealth';
import type {
  Article,
  Author,
  AuthorArticlesResult,
  AuthorWithCount,
  DataProvider,
  FeedQueryOptions,
  PaginatedResult,
  Rubric,
  RubricWithCount,
  SearchQueryOptions,
  Tag,
  TagWithCount,
} from '@/lib/types';

function emptyPage<T>(page = 1, pageSize = 12): PaginatedResult<T> {
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, pageSize);
  return {
    items: [],
    total: 0,
    page: safePage,
    pageSize: safeSize,
    totalPages: 1,
  };
}

/**
 * Wraps a primary DataProvider so transient DB outages (D1 overload, etc.)
 * return empty/null results instead of crashing SSR. Optionally retries via
 * a markdown filesystem fallback when configured.
 */
export class ResilientDataProvider implements DataProvider {
  constructor(
    private readonly primary: DataProvider,
    private readonly fallback: DataProvider | null = null
  ) {}

  private async run<T>(op: string, empty: T, invoke: (p: DataProvider) => Promise<T>): Promise<T> {
    try {
      return await invoke(this.primary);
    } catch (error) {
      markDbDegraded(error);
      if (this.fallback) {
        try {
          return await invoke(this.fallback);
        } catch (fallbackError) {
          console.error(`[db] fallback ${op} failed:`, fallbackError);
        }
      }
      return empty;
    }
  }

  getLatestArticles(page: number, pageSize: number, language?: string) {
    return this.run('getLatestArticles', emptyPage<Article>(page, pageSize), (p) =>
      p.getLatestArticles(page, pageSize, language)
    );
  }

  getArticleBySlug(slug: string, language?: string) {
    return this.run('getArticleBySlug', null, (p) => p.getArticleBySlug(slug, language));
  }

  getAuthors(language?: string) {
    return this.run('getAuthors', [] as Author[], (p) => p.getAuthors(language));
  }

  getAuthorsPaginated(page: number, pageSize: number, language?: string) {
    return this.run('getAuthorsPaginated', emptyPage<AuthorWithCount>(page, pageSize), (p) =>
      p.getAuthorsPaginated(page, pageSize, language)
    );
  }

  getAuthorBySlug(slug: string, language?: string) {
    return this.run('getAuthorBySlug', null, (p) => p.getAuthorBySlug(slug, language));
  }

  getAuthorBySlugPaginated(slug: string, page: number, pageSize: number, language?: string) {
    return this.run('getAuthorBySlugPaginated', null as AuthorArticlesResult | null, (p) =>
      p.getAuthorBySlugPaginated(slug, page, pageSize, language)
    );
  }

  getRubricsWithCount(language?: string) {
    return this.run('getRubricsWithCount', [] as RubricWithCount[], (p) =>
      p.getRubricsWithCount(language)
    );
  }

  getTagsWithCount(language?: string) {
    return this.run('getTagsWithCount', [] as TagWithCount[], (p) =>
      p.getTagsWithCount(language)
    );
  }

  getArticlesByRubric(rubricSlug: string, page: number, pageSize: number, language?: string) {
    return this.run(
      'getArticlesByRubric',
      null as { rubric: Rubric; result: PaginatedResult<Article> } | null,
      (p) => p.getArticlesByRubric(rubricSlug, page, pageSize, language)
    );
  }

  getArticlesByTag(tagSlug: string, page: number, pageSize: number, language?: string) {
    return this.run(
      'getArticlesByTag',
      null as { tag: Tag; result: PaginatedResult<Article> } | null,
      (p) => p.getArticlesByTag(tagSlug, page, pageSize, language)
    );
  }

  getArchiveYears(language?: string) {
    return this.run('getArchiveYears', [] as { year: number; count: number }[], (p) =>
      p.getArchiveYears(language)
    );
  }

  getArticlesByYear(year: number, page: number, pageSize: number, language?: string) {
    return this.run('getArticlesByYear', emptyPage<Article>(page, pageSize), (p) =>
      p.getArticlesByYear(year, page, pageSize, language)
    );
  }

  searchArticles(query: string, language?: string, options?: SearchQueryOptions) {
    return this.run('searchArticles', [] as Article[], (p) =>
      p.searchArticles(query, language, options)
    );
  }

  searchArticlesPaginated(
    query: string,
    page: number,
    pageSize: number,
    language?: string,
    options?: SearchQueryOptions
  ) {
    return this.run('searchArticlesPaginated', emptyPage<Article>(page, pageSize), (p) =>
      p.searchArticlesPaginated(query, page, pageSize, language, options)
    );
  }

  getAllArticlesForFeeds(language?: string, options?: FeedQueryOptions) {
    return this.run('getAllArticlesForFeeds', [] as Article[], (p) =>
      p.getAllArticlesForFeeds(language, options)
    );
  }
}
