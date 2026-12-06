import { Pool, type PoolConfig } from 'pg';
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
import { readEnv, readEnvFlag } from '@/lib/env';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';

interface PgArticleRow {
  id: string;
  language: string | null;
  slug: string;
  title: string;
  subtitle: string | null;
  content_html: string | null;
  raw_text: string | null;
  published_at: string | Date;
  updated_at: string | Date | null;
  year?: number | null;
  month?: number | null;
  ym?: number | null;
  reading_minutes?: number | null;
  genre: string | null;
  source: string | null;
  cover_image: string | null;
  cover_caption: string | null;
  featured: boolean | null;
  rubric_slug: string | null;
  rubric_name: string | null;
  rubric_language: string | null;
  authors: Author[] | null;
  tags: Tag[] | null;
}

export class PostgresProvider implements DataProvider {
  private pool: Pool;

  constructor(poolOrConfig?: Pool | PoolConfig) {
    // Pool and test mocks both expose `.query`; PoolConfig does not.
    if (poolOrConfig && typeof (poolOrConfig as Pool).query === 'function') {
      this.pool = poolOrConfig as Pool;
      return;
    }

    if (poolOrConfig) {
      this.pool = new Pool(poolOrConfig as PoolConfig);
      return;
    }

    const connectionString = readEnv('PRIVATE_POSTGRES_URL');
    if (!connectionString) {
      throw new Error('Не задан PRIVATE_POSTGRES_URL для PostgresProvider');
    }

    // SSL modes 'prefer', 'require', and 'verify-ca' are treated as aliases for 'verify-full'
    // ?sslmode=require&uselibpqcompat=true
    const useSsl =
      readEnv('PRIVATE_POSTGRES_SSLMODE').toLowerCase() === 'require' ||
      readEnvFlag('PRIVATE_POSTGRES_SSL') ||
      connectionString.includes('sslmode=require');

    this.pool = new Pool({
      connectionString,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    });
  }

  private mapRow(row: PgArticleRow): Article {
    const articleLanguage = String(row.language || 'en');
    const authors: Author[] = Array.isArray(row.authors)
      ? row.authors
          .filter((au) => Boolean(au?.name))
          .map((au) => ({
            id: au.id ? String(au.id) : undefined,
            language: String(au.language || articleLanguage),
            slug: String(au.slug),
            name: String(au.name),
            role: au.role || undefined,
            bio: au.bio || undefined,
            avatar: au.avatar || undefined,
          }))
      : [];

    const tags: Tag[] = Array.isArray(row.tags)
      ? row.tags
          .filter((t) => Boolean(t?.name))
          .map((t) => ({
            language: String(t.language || articleLanguage),
            slug: String(t.slug),
            name: String(t.name),
          }))
      : [];

    const fallbackAuthor: Author = authors[0] ?? {
      slug: defaultAuthorSlug(articleLanguage),
      name: defaultAuthorName(articleLanguage),
      language: articleLanguage,
    };

    return {
      id: String(row.id),
      language: articleLanguage,
      slug: String(row.slug),
      title: String(row.title),
      subtitle: row.subtitle || '',
      contentHtml: sanitizeArticleHtml(row.content_html || ''),
      rawText: row.raw_text || undefined,
      publishedAt: new Date(row.published_at),
      updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
      year: row.year != null && Number(row.year) > 0 ? Number(row.year) : undefined,
      month: row.month != null && Number(row.month) > 0 ? Number(row.month) : undefined,
      ym: row.ym != null && Number(row.ym) > 0 ? Number(row.ym) : undefined,
      readingMinutes:
        row.reading_minutes != null && Number(row.reading_minutes) > 0
          ? Number(row.reading_minutes)
          : undefined,
      rubric: {
        language: String(row.rubric_language || articleLanguage),
        slug: row.rubric_slug || defaultRubricSlug(articleLanguage),
        name: row.rubric_name || defaultRubricName(articleLanguage),
      },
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

  private baseSelectSql(includeBody = true, extraJoins = ''): string {
    const bodyCols = includeBody
      ? `a.content_html,
        a.plain_text AS raw_text,`
      : `''::text AS content_html,
        NULL::text AS raw_text,`;
    return `
      SELECT
        a.id,
        a.language,
        a.slug,
        a.title,
        a.subtitle,
        ${bodyCols}
        a.published_at,
        a.updated_at,
        a.year,
        a.month,
        a.ym,
        a.reading_minutes,
        a.genre,
        a.source,
        a.cover_image,
        a.cover_caption,
        a.featured,
        r.slug AS rubric_slug,
        r.name AS rubric_name,
        r.language AS rubric_language,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'id', au.id,
                'language', au.language,
                'slug', au.slug,
                'name', au.name,
                'role', au.role,
                'bio', au.bio,
                'avatar', au.avatar
              )
              ORDER BY aa.position ASC
            )
            FROM article_authors aa
            JOIN authors au ON au.id = aa.author_id
            WHERE aa.article_id = a.id
          ),
          '[]'::json
        ) AS authors,
        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'language', t.language,
                'slug', t.slug,
                'name', t.name
              )
            )
            FROM article_tags at
            JOIN tags t ON t.id = at.tag_id
            WHERE at.article_id = a.id
          ),
          '[]'::json
        ) AS tags
      FROM articles a
      LEFT JOIN rubrics r ON r.id = a.rubric_id
      ${extraJoins}
      WHERE a.draft = false
    `;
  }

  /**
   * FTS via articles.search_vector (+ author/tag/rubric name indexes).
   * Hit sets start from GIN indexes, then join to article ids.
   * Requires schema.postgres.sql / migrate-pg-scale.sql.
   */
  private searchWhereSql(queryParam: string, languageParam?: string): string {
    const languageClause = languageParam ? `a.language = ${languageParam} AND ` : '';
    return `
      WHERE ${languageClause}a.draft = false AND a.id IN (
        SELECT id
        FROM articles
        WHERE draft = false
          AND search_vector @@ websearch_to_tsquery('simple', ${queryParam})
          ${languageParam ? `AND language = ${languageParam}` : ''}

        UNION

        SELECT a2.id
        FROM rubrics r
        JOIN articles a2 ON a2.rubric_id = r.id
        WHERE a2.draft = false
          AND to_tsvector('simple', coalesce(r.name, '')) @@ websearch_to_tsquery('simple', ${queryParam})
          ${languageParam ? `AND a2.language = ${languageParam}` : ''}

        UNION

        SELECT a2.id
        FROM authors au
        JOIN article_authors aa ON aa.author_id = au.id
        JOIN articles a2 ON a2.id = aa.article_id
        WHERE a2.draft = false
          AND to_tsvector('simple', coalesce(au.name, '')) @@ websearch_to_tsquery('simple', ${queryParam})
          ${languageParam ? `AND a2.language = ${languageParam}` : ''}

        UNION

        SELECT a2.id
        FROM tags t
        JOIN article_tags at ON at.tag_id = t.id
        JOIN articles a2 ON a2.id = at.article_id
        WHERE a2.draft = false
          AND to_tsvector('simple', coalesce(t.name, '')) @@ websearch_to_tsquery('simple', ${queryParam})
          ${languageParam ? `AND a2.language = ${languageParam}` : ''}
      )`;
  }

  async getLatestArticles(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    const countRes = language
      ? await this.pool.query<{ total: string | number }>(
          'SELECT COUNT(*)::int AS total FROM articles WHERE draft = false AND language = $1',
          [language]
        )
      : await this.pool.query<{ total: string | number }>(
          'SELECT COUNT(*)::int AS total FROM articles WHERE draft = false'
        );
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.pool.query<PgArticleRow>(
          `${this.baseSelectSql(false)} AND a.language = $1 ORDER BY a.published_at DESC LIMIT $2 OFFSET $3`,
          [language, safePageSize, offset]
        )
      : await this.pool.query<PgArticleRow>(
          `${this.baseSelectSql(false)} ORDER BY a.published_at DESC LIMIT $1 OFFSET $2`,
          [safePageSize, offset]
        );

    return {
      items: rowsRes.rows.map((row) => this.mapRow(row)),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  async getArticleBySlug(slug: string, language?: string): Promise<Article | null> {
    const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
    const res = language
      ? await this.pool.query<PgArticleRow>(
          `${this.baseSelectSql()} AND a.slug = $1 AND a.language = $2 LIMIT 1`,
          [cleanSlug, language]
        )
      : await this.pool.query<PgArticleRow>(`${this.baseSelectSql()} AND a.slug = $1 LIMIT 1`, [
          cleanSlug,
        ]);
    const row = res.rows[0];
    return row ? this.mapRow(row) : null;
  }

  async getAuthors(language?: string): Promise<Author[]> {
    const res = language
      ? await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
          article_count: string | number;
        }>(
          `
            SELECT
              au.id,
              au.language,
              au.slug,
              au.name,
              au.role,
              au.bio,
              au.avatar,
              COUNT(a.id)::int AS article_count
            FROM authors au
            JOIN article_authors aa ON aa.author_id = au.id
            JOIN articles a ON a.id = aa.article_id AND a.draft = false
            WHERE au.language = $1
            GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
            ORDER BY article_count DESC, au.name ASC
          `,
          [language]
        )
      : await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
          article_count: string | number;
        }>(`
          SELECT
            au.id,
            au.language,
            au.slug,
            au.name,
            au.role,
            au.bio,
            au.avatar,
            COUNT(a.id)::int AS article_count
          FROM authors au
          JOIN article_authors aa ON aa.author_id = au.id
          JOIN articles a ON a.id = aa.article_id AND a.draft = false
          GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
          ORDER BY article_count DESC, au.name ASC
        `);

    return res.rows
      .map((row) => ({
        author: {
          id: String(row.id),
          language: String(row.language || 'en'),
          slug: String(row.slug),
          name: String(row.name),
          role: row.role || undefined,
          bio: row.bio || undefined,
          avatar: row.avatar || undefined,
        },
        count: Number(row.article_count ?? 0),
      }))
      .sort((a, b) => b.count - a.count || a.author.name.localeCompare(b.author.name, 'ru'))
      .map((entry) => entry.author);
  }

  async getAuthorsPaginated(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<AuthorWithCount>> {
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);

    const countRes = language
      ? await this.pool.query<{ total: string | number }>(
          `
            SELECT COUNT(*)::int AS total FROM (
              SELECT au.id
              FROM authors au
              JOIN article_authors aa ON aa.author_id = au.id
              JOIN articles a ON a.id = aa.article_id AND a.draft = false
              WHERE au.language = $1
              GROUP BY au.id
            ) scoped
          `,
          [language]
        )
      : await this.pool.query<{ total: string | number }>(`
          SELECT COUNT(*)::int AS total FROM (
            SELECT au.id
            FROM authors au
            JOIN article_authors aa ON aa.author_id = au.id
            JOIN articles a ON a.id = aa.article_id AND a.draft = false
            GROUP BY au.id
          ) scoped
        `);
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
          article_count: string | number;
        }>(
          `
            SELECT
              au.id,
              au.language,
              au.slug,
              au.name,
              au.role,
              au.bio,
              au.avatar,
              COUNT(a.id)::int AS article_count
            FROM authors au
            JOIN article_authors aa ON aa.author_id = au.id
            JOIN articles a ON a.id = aa.article_id AND a.draft = false
            WHERE au.language = $1
            GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
            ORDER BY article_count DESC, au.name ASC
            LIMIT $2 OFFSET $3
          `,
          [language, safePageSize, offset]
        )
      : await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
          article_count: string | number;
        }>(
          `
            SELECT
              au.id,
              au.language,
              au.slug,
              au.name,
              au.role,
              au.bio,
              au.avatar,
              COUNT(a.id)::int AS article_count
            FROM authors au
            JOIN article_authors aa ON aa.author_id = au.id
            JOIN articles a ON a.id = aa.article_id AND a.draft = false
            GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
            ORDER BY article_count DESC, au.name ASC
            LIMIT $1 OFFSET $2
          `,
          [safePageSize, offset]
        );

    const items: AuthorWithCount[] = rowsRes.rows.map((row) => ({
      id: String(row.id),
      language: String(row.language || 'en'),
      slug: String(row.slug),
      name: String(row.name),
      role: row.role || undefined,
      bio: row.bio || undefined,
      avatar: row.avatar || undefined,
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
    const authorRes = language
      ? await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
        }>(
          'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = $1 AND language = $2 LIMIT 1',
          [slug, language]
        )
      : await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
        }>(
          'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = $1 LIMIT 1',
          [slug]
        );
    const authorRow = authorRes.rows[0];
    if (!authorRow) return null;

    const author: Author = {
      id: String(authorRow.id),
      language: String(authorRow.language || 'en'),
      slug: String(authorRow.slug),
      name: String(authorRow.name),
      role: authorRow.role || undefined,
      bio: authorRow.bio || undefined,
      avatar: authorRow.avatar || undefined,
    };

    const artRes = language
      ? await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false, 'JOIN article_authors aa ON aa.article_id = a.id')}
            AND aa.author_id = $1 AND a.language = $2
            ORDER BY a.published_at DESC
          `,
          [authorRow.id, language]
        )
      : await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false, 'JOIN article_authors aa ON aa.article_id = a.id')}
            AND aa.author_id = $1
            ORDER BY a.published_at DESC
          `,
          [authorRow.id]
        );

    const articles = artRes.rows.map((row) => this.mapRow(row));
    if (!articles.length) return null;
    return { author, articles };
  }

  async getAuthorBySlugPaginated(
    slug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<AuthorArticlesResult | null> {
    const authorRes = language
      ? await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
        }>(
          'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = $1 AND language = $2 LIMIT 1',
          [slug, language]
        )
      : await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
          role: string | null;
          bio: string | null;
          avatar: string | null;
        }>(
          'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = $1 LIMIT 1',
          [slug]
        );
    const authorRow = authorRes.rows[0];
    if (!authorRow) return null;

    const author: Author = {
      id: String(authorRow.id),
      language: String(authorRow.language || 'en'),
      slug: String(authorRow.slug),
      name: String(authorRow.name),
      role: authorRow.role || undefined,
      bio: authorRow.bio || undefined,
      avatar: authorRow.avatar || undefined,
    };

    const countRes = language
      ? await this.pool.query<{ total: string | number }>(
          `
            SELECT COUNT(*)::int AS total
            FROM article_authors aa
            JOIN articles a ON a.id = aa.article_id
            WHERE aa.author_id = $1 AND a.draft = false AND a.language = $2
          `,
          [authorRow.id, language]
        )
      : await this.pool.query<{ total: string | number }>(
          `
            SELECT COUNT(*)::int AS total
            FROM article_authors aa
            JOIN articles a ON a.id = aa.article_id
            WHERE aa.author_id = $1 AND a.draft = false
          `,
          [authorRow.id]
        );
    const total = Number(countRes.rows[0]?.total ?? 0);
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * safePageSize;

    const artRes = language
      ? await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false, 'JOIN article_authors aa ON aa.article_id = a.id')}
            AND aa.author_id = $1 AND a.language = $2
            ORDER BY a.published_at DESC
            LIMIT $3 OFFSET $4
          `,
          [authorRow.id, language, safePageSize, offset]
        )
      : await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false, 'JOIN article_authors aa ON aa.article_id = a.id')}
            AND aa.author_id = $1
            ORDER BY a.published_at DESC
            LIMIT $2 OFFSET $3
          `,
          [authorRow.id, safePageSize, offset]
        );

    const items = artRes.rows.map((row) => this.mapRow(row));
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
    const res = language
      ? await this.pool.query<{
          language: string;
          slug: string;
          name: string;
          count: string | number;
        }>(
          `
            SELECT r.language, r.slug, r.name, COUNT(a.id)::int AS count
            FROM rubrics r
            JOIN articles a ON a.rubric_id = r.id AND a.draft = false
            WHERE r.language = $1
            GROUP BY r.id, r.language, r.slug, r.name
            HAVING COUNT(a.id) > 0
            ORDER BY count DESC, r.name ASC
          `,
          [language]
        )
      : await this.pool.query<{
          language: string;
          slug: string;
          name: string;
          count: string | number;
        }>(`
          SELECT r.language, r.slug, r.name, COUNT(a.id)::int AS count
          FROM rubrics r
          LEFT JOIN articles a ON a.rubric_id = r.id AND a.draft = false
          GROUP BY r.id, r.language, r.slug, r.name
          HAVING COUNT(a.id) > 0
          ORDER BY count DESC, r.name ASC
        `);

    return res.rows.map((row) => ({
      language: String(row.language || 'en'),
      slug: String(row.slug),
      name: String(row.name),
      count: Number(row.count ?? 0),
    }));
  }

  async getTagsWithCount(language?: string): Promise<TagWithCount[]> {
    const res = language
      ? await this.pool.query<{
          language: string;
          slug: string;
          name: string;
          count: string | number;
        }>(
          `
            SELECT t.language, t.slug, t.name, COUNT(a.id)::int AS count
            FROM tags t
            JOIN article_tags at ON at.tag_id = t.id
            JOIN articles a ON a.id = at.article_id AND a.draft = false
            WHERE t.language = $1
            GROUP BY t.id, t.language, t.slug, t.name
            HAVING COUNT(a.id) > 0
            ORDER BY count DESC, t.name ASC
          `,
          [language]
        )
      : await this.pool.query<{
          language: string;
          slug: string;
          name: string;
          count: string | number;
        }>(`
          SELECT t.language, t.slug, t.name, COUNT(a.id)::int AS count
          FROM tags t
          LEFT JOIN article_tags at ON at.tag_id = t.id
          LEFT JOIN articles a ON a.id = at.article_id AND a.draft = false
          GROUP BY t.id, t.language, t.slug, t.name
          HAVING COUNT(a.id) > 0
          ORDER BY count DESC, t.name ASC
        `);

    return res.rows.map((row) => ({
      language: String(row.language || 'en'),
      slug: String(row.slug),
      name: String(row.name),
      count: Number(row.count ?? 0),
    }));
  }

  async getArticlesByRubric(
    rubricSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ rubric: Rubric; result: PaginatedResult<Article> } | null> {
    const rubricRes = language
      ? await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
        }>(
          'SELECT id, language, slug, name FROM rubrics WHERE slug = $1 AND language = $2 LIMIT 1',
          [rubricSlug, language]
        )
      : await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
        }>('SELECT id, language, slug, name FROM rubrics WHERE slug = $1 LIMIT 1', [rubricSlug]);
    const rubricRow = rubricRes.rows[0];
    if (!rubricRow) return null;

    const rubric: Rubric = {
      language: String(rubricRow.language || 'en'),
      slug: String(rubricRow.slug),
      name: String(rubricRow.name),
    };

    const countRes = language
      ? await this.pool.query<{ total: string | number }>(
          'SELECT COUNT(*)::int AS total FROM articles WHERE draft = false AND rubric_id = $1 AND language = $2',
          [rubricRow.id, language]
        )
      : await this.pool.query<{ total: string | number }>(
          'SELECT COUNT(*)::int AS total FROM articles WHERE draft = false AND rubric_id = $1',
          [rubricRow.id]
        );
    const total = Number(countRes.rows[0]?.total ?? 0);
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.pool.query<PgArticleRow>(
          `${this.baseSelectSql(false)} AND a.rubric_id = $1 AND a.language = $2 ORDER BY a.published_at DESC LIMIT $3 OFFSET $4`,
          [rubricRow.id, language, safePageSize, offset]
        )
      : await this.pool.query<PgArticleRow>(
          `${this.baseSelectSql(false)} AND a.rubric_id = $1 ORDER BY a.published_at DESC LIMIT $2 OFFSET $3`,
          [rubricRow.id, safePageSize, offset]
        );

    return {
      rubric,
      result: {
        items: rowsRes.rows.map((row) => this.mapRow(row)),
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
    const tagRes = language
      ? await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
        }>('SELECT id, language, slug, name FROM tags WHERE slug = $1 AND language = $2 LIMIT 1', [
          tagSlug,
          language,
        ])
      : await this.pool.query<{
          id: string;
          language: string;
          slug: string;
          name: string;
        }>('SELECT id, language, slug, name FROM tags WHERE slug = $1 LIMIT 1', [tagSlug]);
    const tagRow = tagRes.rows[0];
    if (!tagRow) return null;

    const tag: Tag = {
      language: String(tagRow.language || 'en'),
      slug: String(tagRow.slug),
      name: String(tagRow.name),
    };

    const countRes = language
      ? await this.pool.query<{ total: string | number }>(
          `
            SELECT COUNT(*)::int AS total
            FROM article_tags at
            JOIN articles a ON a.id = at.article_id
            WHERE at.tag_id = $1 AND a.draft = false AND a.language = $2
          `,
          [tagRow.id, language]
        )
      : await this.pool.query<{ total: string | number }>(
          `
            SELECT COUNT(*)::int AS total
            FROM article_tags at
            JOIN articles a ON a.id = at.article_id
            WHERE at.tag_id = $1 AND a.draft = false
          `,
          [tagRow.id]
        );
    const total = Number(countRes.rows[0]?.total ?? 0);
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false, 'JOIN article_tags at ON at.article_id = a.id')}
            AND at.tag_id = $1 AND a.language = $2
            ORDER BY a.published_at DESC
            LIMIT $3 OFFSET $4
          `,
          [tagRow.id, language, safePageSize, offset]
        )
      : await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false, 'JOIN article_tags at ON at.article_id = a.id')}
            AND at.tag_id = $1
            ORDER BY a.published_at DESC
            LIMIT $2 OFFSET $3
          `,
          [tagRow.id, safePageSize, offset]
        );

    return {
      tag,
      result: {
        items: rowsRes.rows.map((row) => this.mapRow(row)),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      },
    };
  }

  /**
   * Denormalized `year` (partial index WHERE year > 0).
   * Fallback for rows still at 0 during/before backfill.
   */
  private effectiveYearSql(alias = ''): string {
    const col = alias ? `${alias}.year` : 'year';
    const published = alias ? `${alias}.published_at` : 'published_at';
    return `CASE WHEN ${col} > 0 THEN ${col} ELSE EXTRACT(YEAR FROM ${published} AT TIME ZONE 'UTC')::int END`;
  }

  /** Archive year filter that can use idx on year for the common backfilled path. */
  private yearFilterSql(alias: string, yearParam: string): string {
    const col = `${alias}.year`;
    const published = `${alias}.published_at`;
    return `(
      ${col} = ${yearParam}
      OR (
        ${col} = 0
        AND EXTRACT(YEAR FROM ${published} AT TIME ZONE 'UTC')::int = ${yearParam}
      )
    )`;
  }

  async getArchiveYears(language?: string): Promise<{ year: number; count: number }[]> {
    const yearExpr = this.effectiveYearSql();
    const res = language
      ? await this.pool.query<{
          year: string | number;
          count: string | number;
        }>(
          `
            SELECT pub_year AS year, COUNT(*)::int AS count
            FROM (
              SELECT ${yearExpr} AS pub_year
              FROM articles
              WHERE draft = false AND language = $1
            ) AS t
            WHERE pub_year > 0
            GROUP BY pub_year
            ORDER BY pub_year DESC
          `,
          [language]
        )
      : await this.pool.query<{
          year: string | number;
          count: string | number;
        }>(`
          SELECT pub_year AS year, COUNT(*)::int AS count
          FROM (
            SELECT ${yearExpr} AS pub_year
            FROM articles
            WHERE draft = false
          ) AS t
          WHERE pub_year > 0
          GROUP BY pub_year
          ORDER BY pub_year DESC
        `);

    return res.rows.map((row) => ({
      year: Number(row.year),
      count: Number(row.count ?? 0),
    }));
  }

  async getArticlesByYear(
    year: number,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const safePageSize = Math.max(1, pageSize);
    const requestedPage = Math.max(1, page);
    const yearFilter = this.yearFilterSql('a', '$1');

    const countRes = language
      ? await this.pool.query<{ total: string | number }>(
          `SELECT COUNT(*)::int AS total FROM articles a WHERE a.draft = false AND ${yearFilter} AND a.language = $2`,
          [year, language]
        )
      : await this.pool.query<{ total: string | number }>(
          `SELECT COUNT(*)::int AS total FROM articles a WHERE a.draft = false AND ${yearFilter}`,
          [year]
        );
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false)}
            AND ${yearFilter} AND a.language = $2
            ORDER BY a.published_at DESC
            LIMIT $3 OFFSET $4
          `,
          [year, language, safePageSize, offset]
        )
      : await this.pool.query<PgArticleRow>(
          `
            ${this.baseSelectSql(false)}
            AND ${yearFilter}
            ORDER BY a.published_at DESC
            LIMIT $2 OFFSET $3
          `,
          [year, safePageSize, offset]
        );

    return {
      items: rowsRes.rows.map((row) => this.mapRow(row)),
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

    const languageParam = language ? '$1' : undefined;
    const queryParam = language ? '$2' : '$1';
    const args = language ? [language, q] : [q];
    const includeBody = options?.includeBody === true;
    const res = await this.pool.query<PgArticleRow>(
      `
        ${this.baseSelectSql(includeBody)}
        ${this.searchWhereSql(queryParam, languageParam)}
        ORDER BY a.published_at DESC
      `,
      args
    );

    return this.withoutSearchBody(
      res.rows.map((row) => this.mapRow(row)),
      options
    );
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

    const languageParam = language ? '$1' : undefined;
    const queryParam = language ? '$2' : '$1';
    const args = language ? [language, q] : [q];
    const includeBody = options?.includeBody === true;

    const countRes = await this.pool.query<{ total: string | number }>(
      `
        SELECT COUNT(*)::int AS total
        FROM articles a
        ${this.searchWhereSql(queryParam, languageParam)}
      `,
      args
    );
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const pageOffset = (safePage - 1) * safePageSize;
    const limitParam = `$${args.length + 1}`;
    const offsetParam = `$${args.length + 2}`;

    const rowsRes = await this.pool.query<PgArticleRow>(
      `
        ${this.baseSelectSql(includeBody)}
        ${this.searchWhereSql(queryParam, languageParam)}
        ORDER BY a.published_at DESC
        LIMIT ${limitParam} OFFSET ${offsetParam}
      `,
      [...args, safePageSize, pageOffset]
    );

    return {
      items: this.withoutSearchBody(
        rowsRes.rows.map((row) => this.mapRow(row)),
        options
      ),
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
    const limit =
      typeof options?.limit === 'number' && options.limit > 0
        ? Math.floor(options.limit)
        : undefined;
    const args: unknown[] = [];
    let sql = this.baseSelectSql(includeBody);
    if (language) {
      args.push(language);
      sql += ` AND a.language = $${args.length}`;
    }
    sql += ' ORDER BY a.published_at DESC';
    if (limit != null) {
      args.push(limit);
      sql += ` LIMIT $${args.length}`;
    }
    const res = await this.pool.query<PgArticleRow>(sql, args);
    return res.rows.map((row) => this.mapRow(row));
  }
}
