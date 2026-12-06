export interface Rubric {
  slug: string;
  name: string;
  /** Default locale this rubric belongs to (matches content language folder). */
  language: string;
}

export interface RubricWithCount extends Rubric {
  count: number;
}

export interface Tag {
  slug: string;
  name: string;
  /** Default locale this tag belongs to. */
  language: string;
}

export interface TagWithCount extends Tag {
  count: number;
}

export interface Author {
  id?: string;
  slug: string;
  name: string;
  /** Default locale this author belongs to. */
  language: string;
  role?: string;
  bio?: string;
  avatar?: string;
}

export interface AuthorWithCount extends Author {
  articleCount: number;
}

export interface Article {
  id: string;
  /** Language folder from markdownArticlesDir (segment before `articles`), e.g. `en`. */
  language: string;
  slug: string;
  title: string;
  subtitle: string;
  contentHtml: string;
  rawText?: string;
  publishedAt: Date;
  updatedAt?: Date;
  /** Denormalized UTC calendar year (articles.year). */
  year?: number;
  /** Denormalized UTC month 1–12 (articles.month). */
  month?: number;
  /** Denormalized YYYYMM (articles.ym). */
  ym?: number;
  /** Precomputed reading time from migrate (articles.reading_minutes). */
  readingMinutes?: number;
  rubric: Rubric;
  genre: string;
  source?: string;
  tags: Tag[];
  authors: Author[];
  author: Author;
  coverImage?: string;
  coverCaption?: string;
  featured: boolean;
  /** When true, article is omitted from the public site (editorial draft). */
  draft?: boolean;
  /** Urgent / breaking — from frontmatter, genre, or a tag such as "срочно" / "breaking". */
  breaking: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AuthorArticlesResult {
  author: Author;
  result: PaginatedResult<Article>;
}

export interface DataProvider {
  /**
   * Latest articles. When `language` is set, only that locale’s rows are returned.
   */
  getLatestArticles(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>>;
  /** When `language` is set, match both language and slug; otherwise first slug match. */
  getArticleBySlug(slug: string, language?: string): Promise<Article | null>;
  getAuthors(language?: string): Promise<Author[]>;
  /** When `language` is set, only authors with articles in that locale (counts scoped too). */
  getAuthorsPaginated(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<AuthorWithCount>>;
  getAuthorBySlug(
    slug: string,
    language?: string
  ): Promise<{ author: Author; articles: Article[] } | null>;
  getAuthorBySlugPaginated(
    slug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<AuthorArticlesResult | null>;
  /** When `language` is set, only rubrics with articles in that locale (counts scoped too). */
  getRubricsWithCount(language?: string): Promise<RubricWithCount[]>;
  /** When `language` is set, only tags with articles in that locale (counts scoped too). */
  getTagsWithCount(language?: string): Promise<TagWithCount[]>;
  getArticlesByRubric(
    rubricSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ rubric: Rubric; result: PaginatedResult<Article> } | null>;
  getArticlesByTag(
    tagSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ tag: Tag; result: PaginatedResult<Article> } | null>;
  /** When `language` is set, only years that have articles in that locale. */
  getArchiveYears(language?: string): Promise<{ year: number; count: number }[]>;
  getArticlesByYear(
    year: number,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>>;
  /** When `language` is set, search only that locale’s articles. */
  searchArticles(
    query: string,
    language?: string,
    options?: SearchQueryOptions
  ): Promise<Article[]>;
  searchArticlesPaginated(
    query: string,
    page: number,
    pageSize: number,
    language?: string,
    options?: SearchQueryOptions
  ): Promise<PaginatedResult<Article>>;
  /**
   * Articles for RSS / sitemap. When `language` is set, only that locale.
   * Prefer `limit` for RSS and `includeBody: false` for sitemap (D1/HTTP-friendly).
   */
  getAllArticlesForFeeds(language?: string, options?: FeedQueryOptions): Promise<Article[]>;
}

/** Options for article search (UI cards vs agent passages). */
export type SearchQueryOptions = {
  /**
   * When false (default), skip `content_html` / plain text — enough for listing cards.
   * Pass true for Search for Agents passages.
   */
  includeBody?: boolean;
};

/** Options for corpus-wide feed/sitemap queries (avoid pulling full HTML on D1). */
export type FeedQueryOptions = {
  /** Max rows (newest first). */
  limit?: number;
  /**
   * When false, skip `content_html` / plain text (sitemap lastmod / URLs only).
   * Default true for RSS bodies.
   */
  includeBody?: boolean;
};
