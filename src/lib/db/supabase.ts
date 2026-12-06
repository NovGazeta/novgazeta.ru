import 'dotenv/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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
import { deriveBreaking } from '@/lib/breaking';
import {
  defaultAuthorName,
  defaultAuthorSlug,
  defaultRubricName,
  defaultRubricSlug,
} from '@/lib/contentFallbacks';
import { readEnv } from '@/lib/env';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';

/** PostgREST errors are plain objects — wrap so Astro logs a real message. */
function toSupabaseError(error: unknown, context?: string): Error {
  if (error instanceof Error) {
    return context ? new Error(`${context}: ${error.message}`, { cause: error }) : error;
  }

  if (error && typeof error === 'object') {
    const e = error as {
      message?: string;
      code?: string;
      details?: string;
      hint?: string;
      status?: number | string;
    };
    const parts = [
      context,
      e.message?.trim() || undefined,
      e.details?.trim() || undefined,
      e.hint?.trim() || undefined,
      e.code ? `code=${e.code}` : undefined,
      e.status != null ? `status=${e.status}` : undefined,
    ].filter(Boolean);

    const message = parts.join(' — ') || `Supabase error: ${JSON.stringify(error)}`;
    return new Error(message);
  }

  return new Error(context ? `${context}: ${String(error)}` : String(error));
}

interface SupabaseArticleRow {
  id: string;
  language: string | null;
  slug: string;
  title: string;
  subtitle: string | null;
  content_html: string | null;
  plain_text: string | null;
  published_at: string;
  updated_at: string | null;
  year?: number | null;
  month?: number | null;
  ym?: number | null;
  reading_minutes?: number | null;
  genre: string | null;
  source: string | null;
  cover_image: string | null;
  cover_caption: string | null;
  featured: boolean | null;
  rubrics:
    | { slug: string; name: string; language?: string | null }
    | { slug: string; name: string; language?: string | null }[]
    | null;
  article_authors?: {
    position: number;
    authors: Author | Author[] | null;
  }[];
  article_tags?: {
    tags: Tag | Tag[] | null;
  }[];
}

export class SupabaseProvider implements DataProvider {
  private supabase: SupabaseClient;

  constructor(supabase?: SupabaseClient) {
    if (supabase) {
      this.supabase = supabase;
      return;
    }
    const url = readEnv('PRIVATE_SUPABASE_URL');
    const key = readEnv('PRIVATE_SUPABASE_KEY', 'PRIVATE_SUPABASE_ANON_KEY');
    if (!url || !key) {
      throw new Error('Не заданы PRIVATE_SUPABASE_URL и PRIVATE_SUPABASE_KEY');
    }
    this.supabase = createClient(url, key);
  }

  private mapArticle(row: SupabaseArticleRow): Article {
    const articleLanguage = row.language || 'en';
    const rubricRaw = Array.isArray(row.rubrics) ? row.rubrics[0] : row.rubrics;
    const rubric: Rubric = {
      language: rubricRaw?.language || articleLanguage,
      slug: rubricRaw?.slug || defaultRubricSlug(articleLanguage),
      name: rubricRaw?.name || defaultRubricName(articleLanguage),
    };

    const sortedAuthorLinks = [...(row.article_authors ?? [])].sort(
      (a, b) => (a.position ?? 0) - (b.position ?? 0)
    );

    const authors: Author[] = [];
    for (const link of sortedAuthorLinks) {
      const au = Array.isArray(link.authors) ? link.authors[0] : link.authors;
      if (au?.name) {
        authors.push({
          id: au.id,
          language: au.language || articleLanguage,
          slug: au.slug,
          name: au.name,
          role: au.role || undefined,
          bio: au.bio || undefined,
          avatar: au.avatar || undefined,
        });
      }
    }

    const tags: Tag[] = [];
    for (const link of row.article_tags ?? []) {
      const t = Array.isArray(link.tags) ? link.tags[0] : link.tags;
      if (t?.name) {
        tags.push({
          language: t.language || articleLanguage,
          slug: t.slug,
          name: t.name,
        });
      }
    }

    const fallbackAuthor: Author = authors[0] ?? {
      slug: defaultAuthorSlug(articleLanguage),
      name: defaultAuthorName(articleLanguage),
      language: articleLanguage,
    };

    return {
      id: row.id,
      language: articleLanguage,
      slug: row.slug,
      title: row.title,
      subtitle: row.subtitle || '',
      contentHtml: sanitizeArticleHtml(row.content_html || ''),
      rawText: row.plain_text || undefined,
      publishedAt: new Date(row.published_at),
      updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
      year: row.year != null && Number(row.year) > 0 ? Number(row.year) : undefined,
      month: row.month != null && Number(row.month) > 0 ? Number(row.month) : undefined,
      ym: row.ym != null && Number(row.ym) > 0 ? Number(row.ym) : undefined,
      readingMinutes:
        row.reading_minutes != null && Number(row.reading_minutes) > 0
          ? Number(row.reading_minutes)
          : undefined,
      rubric,
      genre: row.genre || '',
      source: row.source || undefined,
      tags,
      authors,
      author: fallbackAuthor,
      coverImage: row.cover_image || undefined,
      coverCaption: row.cover_caption || undefined,
      featured: Boolean(row.featured),
      breaking: deriveBreaking({
        genre: row.genre || '',
        tags,
      }),
    };
  }

  private articleSelect(includeBody = true): string {
    const cols = [
      'id',
      'language',
      'slug',
      'title',
      'subtitle',
      ...(includeBody ? ['content_html', 'plain_text'] : []),
      'published_at',
      'updated_at',
      'year',
      'month',
      'ym',
      'reading_minutes',
      'genre',
      'source',
      'cover_image',
      'cover_caption',
      'featured',
      'rubrics (slug, name, language)',
      `article_authors (
        position,
        authors (id, language, slug, name, role, bio, avatar)
      )`,
      `article_tags (
        tags (slug, name, language)
      )`,
    ];
    return `\n      ${cols.join(',\n      ')}\n    `;
  }

  /**
   * Postgres FTS via RPC `search_articles` (tsvector + websearch_to_tsquery).
   * Returns ranked ids; `total` is the full hit count (`count(*) over ()` before LIMIT).
   */
  private async searchArticleHits(
    query: string,
    language: string | undefined,
    limit: number | null,
    offset: number
  ): Promise<{ ids: string[]; total: number }> {
    const safeOffset = Math.max(0, offset);
    const { data, error } = await this.supabase.rpc('search_articles', {
      p_query: query,
      p_language: language ?? null,
      p_limit: limit,
      p_offset: safeOffset,
    });
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as Array<{
      id: string;
      rank?: number;
      published_at?: string;
      total_count?: number | string | null;
    }>;

    const ids = rows.map((row) => String(row.id));
    // Empty page ⇒ no matches for this query (window never emits rows).
    if (ids.length === 0) {
      return { ids: [], total: 0 };
    }

    // Do not fall back to ids.length — that is the current batch, not the corpus total.
    const rawTotal = rows[0]?.total_count;
    if (rawTotal === undefined || rawTotal === null || rawTotal === '') {
      throw new Error('search_articles RPC returned rows without total_count');
    }
    const total = Number(rawTotal);
    if (!Number.isFinite(total) || total < 0) {
      throw new Error(`search_articles RPC returned invalid total_count: ${String(rawTotal)}`);
    }
    if (total < safeOffset + ids.length) {
      throw new Error(
        `search_articles RPC total_count (${total}) is smaller than offset+batch (${safeOffset + ids.length})`
      );
    }

    return { ids, total };
  }

  async getLatestArticles(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    let countQuery = this.supabase.from('articles').select('*', { count: 'exact', head: true });
    if (language) countQuery = countQuery.eq('language', language);
    const { count, error: countError } = await countQuery;
    if (countError) throw toSupabaseError(countError);

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const from = (safePage - 1) * safePageSize;
    const to = from + safePageSize - 1;

    let listQuery = this.supabase
      .from('articles')
      .select(this.articleSelect(false))
      .order('published_at', { ascending: false })
      .range(from, to);
    if (language) listQuery = listQuery.eq('language', language);
    const { data, error } = await listQuery;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as SupabaseArticleRow[];
    return {
      items: rows.map((r) => this.mapArticle(r)),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  async getArticleBySlug(slug: string, language?: string): Promise<Article | null> {
    const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
    let query = this.supabase.from('articles').select(this.articleSelect()).eq('slug', cleanSlug);
    if (language) {
      query = query.eq('language', language);
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw toSupabaseError(error);
    if (!data) return null;
    return this.mapArticle(data as unknown as SupabaseArticleRow);
  }

  private async loadAuthorsWithCount(language?: string): Promise<AuthorWithCount[]> {
    let query = this.supabase
      .from('authors')
      .select('id, language, slug, name, role, bio, avatar, article_authors(article_id)')
      .order('name', { ascending: true });
    if (language) {
      query = query.eq('language', language);
    }
    const { data, error } = await query;
    if (error) throw toSupabaseError(error);

    type AuthorRow = Author & {
      article_authors?: { article_id: string }[];
    };
    const rows = (data ?? []) as unknown as AuthorRow[];

    return rows
      .map((row) => {
        const links = row.article_authors ?? [];
        return {
          id: row.id,
          language: row.language || 'en',
          slug: row.slug,
          name: row.name,
          role: row.role || undefined,
          bio: row.bio || undefined,
          avatar: row.avatar || undefined,
          articleCount: links.length,
        };
      })
      .filter((row) => row.articleCount > 0)
      .sort((a, b) => b.articleCount - a.articleCount || a.name.localeCompare(b.name, 'ru'));
  }

  async getAuthors(language?: string): Promise<Author[]> {
    const authors = await this.loadAuthorsWithCount(language);
    return authors.map(({ articleCount: _count, ...author }) => author);
  }

  async getAuthorsPaginated(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<AuthorWithCount>> {
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    if (language) {
      const authors = await this.loadAuthorsWithCount(language);
      const total = authors.length;
      const totalPages = Math.max(1, Math.ceil(total / safePageSize));
      const safePage = Math.min(requestedPage, totalPages);
      const offset = (safePage - 1) * safePageSize;
      return {
        items: authors.slice(offset, offset + safePageSize),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      };
    }

    const initialOffset = (requestedPage - 1) * safePageSize;

    const { data, error } = await this.supabase.rpc('get_authors_paginated', {
      p_limit: safePageSize,
      p_offset: initialOffset,
    });
    if (error) throw toSupabaseError(error);

    const rows = Array.isArray(data) ? data : [];
    const total = rows.length > 0 ? Number(rows[0].total_count ?? 0) : 0;
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);

    let finalRows = rows;
    if (safePage !== requestedPage) {
      const clampedOffset = (safePage - 1) * safePageSize;
      const { data: clampedData, error: clampedError } = await this.supabase.rpc(
        'get_authors_paginated',
        {
          p_limit: safePageSize,
          p_offset: clampedOffset,
        }
      );
      if (clampedError) throw toSupabaseError(clampedError);
      finalRows = Array.isArray(clampedData) ? clampedData : [];
    }

    const items: AuthorWithCount[] = finalRows.map((row) => ({
      id: String(row.id),
      language: String(row.language || 'en'),
      slug: String(row.slug),
      name: String(row.name),
      role: row.role ? String(row.role) : undefined,
      bio: row.bio ? String(row.bio) : undefined,
      avatar: row.avatar ? String(row.avatar) : undefined,
      articleCount: Number(row.article_count ?? 0),
    }));

    return {
      items,
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  async getAuthorBySlug(
    slug: string,
    language?: string
  ): Promise<{ author: Author; articles: Article[] } | null> {
    let authorQuery = this.supabase
      .from('authors')
      .select('id, language, slug, name, role, bio, avatar')
      .eq('slug', slug);
    if (language) {
      authorQuery = authorQuery.eq('language', language);
    }
    const { data: authorData, error: authorErr } = await authorQuery.maybeSingle();
    if (authorErr) throw toSupabaseError(authorErr);
    if (!authorData) return null;

    const author: Author = {
      id: authorData.id,
      language: authorData.language || 'en',
      slug: authorData.slug,
      name: authorData.name,
      role: authorData.role || undefined,
      bio: authorData.bio || undefined,
      avatar: authorData.avatar || undefined,
    };

    const { data: links, error: linksErr } = await this.supabase
      .from('article_authors')
      .select('article_id')
      .eq('author_id', authorData.id);
    if (linksErr) throw toSupabaseError(linksErr);

    const articleIds = (links ?? []).map((l) => l.article_id);
    if (!articleIds.length) return null;

    let artQuery = this.supabase
      .from('articles')
      .select(this.articleSelect(false))
      .in('id', articleIds)
      .order('published_at', { ascending: false });
    if (language) artQuery = artQuery.eq('language', language);

    const { data: artData, error: artErr } = await artQuery;
    if (artErr) throw toSupabaseError(artErr);

    const articles = ((artData ?? []) as unknown as SupabaseArticleRow[]).map((r) =>
      this.mapArticle(r)
    );
    if (!articles.length) return null;
    return { author, articles };
  }

  async getAuthorBySlugPaginated(
    slug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<AuthorArticlesResult | null> {
    let authorQuery = this.supabase
      .from('authors')
      .select('id, language, slug, name, role, bio, avatar')
      .eq('slug', slug);
    if (language) {
      authorQuery = authorQuery.eq('language', language);
    }
    const { data: authorData, error: authorErr } = await authorQuery.maybeSingle();
    if (authorErr) throw toSupabaseError(authorErr);
    if (!authorData) return null;

    const author: Author = {
      id: authorData.id,
      language: authorData.language || 'en',
      slug: authorData.slug,
      name: authorData.name,
      role: authorData.role || undefined,
      bio: authorData.bio || undefined,
      avatar: authorData.avatar || undefined,
    };

    const { data: links, error: linksErr } = await this.supabase
      .from('article_authors')
      .select('article_id')
      .eq('author_id', authorData.id);
    if (linksErr) throw toSupabaseError(linksErr);

    const linkedIds = (links ?? []).map((l) => l.article_id);
    if (!linkedIds.length) return null;

    let countQuery = this.supabase
      .from('articles')
      .select('id', { count: 'exact', head: true })
      .in('id', linkedIds);
    if (language) countQuery = countQuery.eq('language', language);
    const { count, error: countErr } = await countQuery;
    if (countErr) throw toSupabaseError(countErr);

    const total = count ?? 0;
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const from = (safePage - 1) * safePageSize;
    const to = from + safePageSize - 1;

    let artQuery = this.supabase
      .from('articles')
      .select(this.articleSelect(false))
      .in('id', linkedIds)
      .order('published_at', { ascending: false })
      .range(from, to);
    if (language) artQuery = artQuery.eq('language', language);

    const { data: artData, error: artErr } = await artQuery;
    if (artErr) throw toSupabaseError(artErr);

    const items = ((artData ?? []) as unknown as SupabaseArticleRow[]).map((r) =>
      this.mapArticle(r)
    );
    if (!items.length) return null;

    return {
      author,
      result: {
        items,
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      },
    };
  }

  async getRubricsWithCount(language?: string): Promise<RubricWithCount[]> {
    let query = this.supabase.from('rubrics').select('slug, name, language, articles(id)');
    if (language) {
      query = query.eq('language', language);
    }
    const { data, error } = await query;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as {
      slug: string;
      name: string;
      language?: string | null;
      articles?: { id: string }[];
    }[];

    return rows
      .map((r) => ({
        language: r.language || 'en',
        slug: r.slug,
        name: r.name,
        count: r.articles?.length ?? 0,
      }))
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  }

  async getTagsWithCount(language?: string): Promise<TagWithCount[]> {
    let query = this.supabase.from('tags').select('slug, name, language, article_tags(article_id)');
    if (language) {
      query = query.eq('language', language);
    }
    const { data, error } = await query;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as {
      slug: string;
      name: string;
      language?: string | null;
      article_tags?: { article_id: string }[];
    }[];

    return rows
      .map((t) => ({
        language: t.language || 'en',
        slug: t.slug,
        name: t.name,
        count: t.article_tags?.length ?? 0,
      }))
      .filter((t) => t.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'));
  }

  async getArticlesByRubric(
    rubricSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ rubric: Rubric; result: PaginatedResult<Article> } | null> {
    let rubricQuery = this.supabase
      .from('rubrics')
      .select('id, slug, name, language')
      .eq('slug', rubricSlug);
    if (language) {
      rubricQuery = rubricQuery.eq('language', language);
    }
    const { data: rubricData, error: rubricErr } = await rubricQuery.maybeSingle();
    if (rubricErr) throw toSupabaseError(rubricErr);
    if (!rubricData) return null;

    const rubric: Rubric = {
      language: rubricData.language || 'en',
      slug: rubricData.slug,
      name: rubricData.name,
    };
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    let countQuery = this.supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('rubric_id', rubricData.id);
    if (language) countQuery = countQuery.eq('language', language);
    const { count, error: countErr } = await countQuery;
    if (countErr) throw toSupabaseError(countErr);

    const total = count ?? 0;
    if (!total) return null;

    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const from = (safePage - 1) * safePageSize;
    const to = from + safePageSize - 1;

    let artQuery = this.supabase
      .from('articles')
      .select(this.articleSelect(false))
      .eq('rubric_id', rubricData.id)
      .order('published_at', { ascending: false })
      .range(from, to);
    if (language) artQuery = artQuery.eq('language', language);
    const { data, error } = await artQuery;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as SupabaseArticleRow[];
    return {
      rubric,
      result: {
        items: rows.map((r) => this.mapArticle(r)),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      },
    };
  }

  async getArticlesByTag(
    tagSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ tag: Tag; result: PaginatedResult<Article> } | null> {
    let tagQuery = this.supabase
      .from('tags')
      .select('id, slug, name, language')
      .eq('slug', tagSlug);
    if (language) tagQuery = tagQuery.eq('language', language);
    const { data: tagData, error: tagErr } = await tagQuery.maybeSingle();
    if (tagErr) throw toSupabaseError(tagErr);
    if (!tagData) return null;

    const tag: Tag = {
      language: tagData.language || 'en',
      slug: tagData.slug,
      name: tagData.name,
    };

    const { data: links, error: linksErr } = await this.supabase
      .from('article_tags')
      .select('article_id')
      .eq('tag_id', tagData.id);
    if (linksErr) throw toSupabaseError(linksErr);

    const articleIds = (links ?? []).map((l) => l.article_id);
    if (!articleIds.length) return null;

    let countQuery = this.supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .in('id', articleIds);
    if (language) countQuery = countQuery.eq('language', language);
    const { count, error: countErr } = await countQuery;
    if (countErr) throw toSupabaseError(countErr);

    const total = count ?? 0;
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const from = (safePage - 1) * safePageSize;
    const to = from + safePageSize - 1;

    let artQuery = this.supabase
      .from('articles')
      .select(this.articleSelect(false))
      .in('id', articleIds)
      .order('published_at', { ascending: false })
      .range(from, to);
    if (language) artQuery = artQuery.eq('language', language);
    const { data, error } = await artQuery;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as SupabaseArticleRow[];
    return {
      tag,
      result: {
        items: rows.map((r) => this.mapArticle(r)),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      },
    };
  }

  async getArchiveYears(language?: string): Promise<{ year: number; count: number }[]> {
    // Aggregate in Postgres — a bare select is capped at PostgREST's 1000-row max.
    const { data, error } = await this.supabase.rpc('get_archive_years', {
      p_language: language ?? null,
    });
    if (error) throw toSupabaseError(error);

    const years = ((data ?? []) as Array<{ year: number | string; article_count: number | string }>)
      .map((row) => ({
        year: Number(row.year),
        count: Number(row.article_count ?? 0),
      }))
      .filter((row) => Number.isFinite(row.year) && row.count > 0);

    // RPC may still group only on denormalized year=0 before backfill / old RPC.
    if (years.length > 0) return years;
    return this.getArchiveYearsFromPublishedAt(language);
  }

  /** Fallback while `articles.year` is unset or RPC predates COALESCE. */
  private async getArchiveYearsFromPublishedAt(
    language?: string
  ): Promise<{ year: number; count: number }[]> {
    const pageSize = 1000;
    const counts = new Map<number, number>();
    for (let from = 0; ; from += pageSize) {
      let query = this.supabase
        .from('articles')
        .select('published_at')
        .order('published_at', { ascending: false })
        .range(from, from + pageSize - 1);
      if (language) query = query.eq('language', language);
      const { data, error } = await query;
      if (error) throw toSupabaseError(error);
      const rows = data ?? [];
      for (const row of rows) {
        const iso = String((row as { published_at?: string }).published_at ?? '');
        const year = new Date(iso).getUTCFullYear();
        if (!Number.isFinite(year) || year <= 0) continue;
        counts.set(year, (counts.get(year) ?? 0) + 1);
      }
      if (rows.length < pageSize) break;
    }
    return Array.from(counts.entries())
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => b.year - a.year);
  }

  async getArticlesByYear(
    year: number,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    let countQuery = this.supabase
      .from('articles')
      .select('*', { count: 'exact', head: true })
      .eq('year', year);
    if (language) countQuery = countQuery.eq('language', language);
    const { count, error: countErr } = await countQuery;

    // Missing column or empty denormalized year → filter by published_at range.
    const usePublishedAt =
      Boolean(countErr) ||
      (countErr == null && (count ?? 0) === 0);
    if (countErr && !/year/i.test(String(countErr.message ?? countErr))) {
      throw toSupabaseError(countErr);
    }

    const startIso = new Date(Date.UTC(year, 0, 1, 0, 0, 0)).toISOString();
    const endIso = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0)).toISOString();

    let total = count ?? 0;
    if (usePublishedAt) {
      let fallbackCount = this.supabase
        .from('articles')
        .select('*', { count: 'exact', head: true })
        .gte('published_at', startIso)
        .lt('published_at', endIso);
      if (language) fallbackCount = fallbackCount.eq('language', language);
      const { count: publishedCount, error: publishedErr } = await fallbackCount;
      if (publishedErr) throw toSupabaseError(publishedErr);
      total = publishedCount ?? 0;
    }

    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const from = (safePage - 1) * safePageSize;
    const to = from + safePageSize - 1;

    let listQuery = this.supabase.from('articles').select(this.articleSelect(false));
    if (usePublishedAt) {
      listQuery = listQuery.gte('published_at', startIso).lt('published_at', endIso);
    } else {
      listQuery = listQuery.eq('year', year);
    }
    listQuery = listQuery.order('published_at', { ascending: false }).range(from, to);
    if (language) listQuery = listQuery.eq('language', language);
    const { data, error } = await listQuery;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as SupabaseArticleRow[];
    return {
      items: rows.map((r) => this.mapArticle(r)),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  private withoutSearchBody(articles: Article[], options?: SearchQueryOptions): Article[] {
    if (options?.includeBody === true) return articles;
    return articles.map((a) => ({ ...a, contentHtml: '', rawText: undefined }));
  }

  async searchArticles(
    query: string,
    language?: string,
    options?: SearchQueryOptions
  ): Promise<Article[]> {
    const q = query.trim();
    if (!q) return [];

    const { ids } = await this.searchArticleHits(q, language, null, 0);
    if (ids.length === 0) return [];

    const includeBody = options?.includeBody === true;
    const { data, error } = await this.supabase
      .from('articles')
      .select(this.articleSelect(includeBody))
      .in('id', ids);
    if (error) throw toSupabaseError(error);

    const byId = new Map(
      ((data ?? []) as unknown as SupabaseArticleRow[]).map((row) => [row.id, row])
    );
    // Prefer RPC order (published_at desc); re-sort defensively if the function is outdated.
    const items = ids
      .map((id) => byId.get(id))
      .filter((row): row is SupabaseArticleRow => Boolean(row))
      .map((row) => this.mapArticle(row))
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    return this.withoutSearchBody(items, options);
  }

  async searchArticlesPaginated(
    query: string,
    page: number,
    pageSize: number,
    language?: string,
    options?: SearchQueryOptions
  ): Promise<PaginatedResult<Article>> {
    const q = query.trim();
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    if (!q) {
      return {
        items: [],
        total: 0,
        page: 1,
        pageSize: safePageSize,
        totalPages: 1,
      };
    }

    // Page 1 fetch also carries total_count (window over the full match set).
    const firstPage = await this.searchArticleHits(q, language, safePageSize, 0);
    const total = firstPage.total;
    const totalPages = Math.max(1, Math.ceil(total / safePageSize) || 1);
    const safePage = Math.min(requestedPage, totalPages);

    if (total === 0) {
      return {
        items: [],
        total: 0,
        page: 1,
        pageSize: safePageSize,
        totalPages: 1,
      };
    }

    const offset = (safePage - 1) * safePageSize;
    const { ids } =
      safePage === 1 ? firstPage : await this.searchArticleHits(q, language, safePageSize, offset);

    if (ids.length === 0) {
      return {
        items: [],
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      };
    }

    const includeBody = options?.includeBody === true;
    const { data, error } = await this.supabase
      .from('articles')
      .select(this.articleSelect(includeBody))
      .in('id', ids);
    if (error) throw toSupabaseError(error);

    const byId = new Map(
      ((data ?? []) as unknown as SupabaseArticleRow[]).map((row) => [row.id, row])
    );
    const items = ids
      .map((id) => byId.get(id))
      .filter((row): row is SupabaseArticleRow => Boolean(row))
      .map((row) => this.mapArticle(row))
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());

    return {
      items: this.withoutSearchBody(items, options),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  async getAllArticlesForFeeds(
    language?: string,
    options?: FeedQueryOptions
  ): Promise<Article[]> {
    const includeBody = options?.includeBody !== false;
    let query = this.supabase
      .from('articles')
      .select(this.articleSelect(includeBody))
      .order('published_at', { ascending: false });
    if (language) query = query.eq('language', language);
    if (typeof options?.limit === 'number' && options.limit > 0) {
      query = query.limit(Math.floor(options.limit));
    }
    const { data, error } = await query;
    if (error) throw toSupabaseError(error);

    const rows = (data ?? []) as unknown as SupabaseArticleRow[];
    return rows.map((r) => this.mapArticle(r));
  }
}
