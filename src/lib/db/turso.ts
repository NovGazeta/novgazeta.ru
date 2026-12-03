import 'dotenv/config';
import { createClient } from '@libsql/client';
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
  Tag,
  TagWithCount,
} from '@/lib/types';
import { deriveBreaking } from '@/lib/breaking';
import { defaultAuthorName, defaultAuthorSlug } from '@/lib/contentFallbacks';
import { readEnv } from '@/lib/env';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';
import type { SqliteDb, SqliteRow } from '@/lib/db/sqliteTypes';

interface ArticleRow {
  id: string;
  language: string | null;
  slug: string;
  title: string;
  subtitle: string;
  content_html: string;
  raw_text: string | null;
  published_at: string;
  updated_at: string | null;
  genre: string;
  source: string | null;
  cover_image: string | null;
  cover_caption: string | null;
  featured: number;
  rubric_slug: string;
  rubric_name: string;
  rubric_language: string | null;
}

export class TursoProvider implements DataProvider {
  private db: SqliteDb;

  /**
   * D1 allows at most 100 bound parameters per query; keep headroom for shared SQLite paths.
   * @see https://developers.cloudflare.com/d1/platform/limits/
   */
  private static readonly IN_CHUNK_SIZE = 80;

  constructor(db?: SqliteDb) {
    if (db) {
      this.db = db;
      return;
    }
    const url = readEnv('PRIVATE_TURSO_DATABASE_URL') || 'file:./.data/local.db';
    const authToken = readEnv('PRIVATE_TURSO_AUTH_TOKEN') || undefined;
    this.db = createClient({ url, authToken }) as unknown as SqliteDb;
  }

  private async hydrateArticles(rows: SqliteRow[]): Promise<Article[]> {
    if (!rows.length) return [];

    const articleRows = rows as unknown as ArticleRow[];
    const articleIds = articleRows.map((r) => String(r.id));

    const authorsByArticle = new Map<string, Author[]>();
    const tagsByArticle = new Map<string, Tag[]>();

    for (let i = 0; i < articleIds.length; i += TursoProvider.IN_CHUNK_SIZE) {
      const chunk = articleIds.slice(i, i + TursoProvider.IN_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');

      const authorsRes = await this.db.execute({
        sql: `
          SELECT
            aa.article_id,
            au.id,
            au.language,
            au.slug,
            au.name,
            au.role,
            au.bio,
            au.avatar,
            aa.position
          FROM article_authors aa
          JOIN authors au ON au.id = aa.author_id
          WHERE aa.article_id IN (${placeholders})
          ORDER BY aa.article_id ASC, aa.position ASC
        `,
        args: chunk,
      });

      const tagsRes = await this.db.execute({
        sql: `
          SELECT
            at.article_id,
            t.language,
            t.slug,
            t.name
          FROM article_tags at
          JOIN tags t ON t.id = at.tag_id
          WHERE at.article_id IN (${placeholders})
        `,
        args: chunk,
      });

      for (const row of authorsRes.rows) {
        const artId = String(row.article_id);
        const list = authorsByArticle.get(artId) ?? [];
        list.push({
          id: String(row.id),
          language: String(row.language || 'en'),
          slug: String(row.slug),
          name: String(row.name),
          role: row.role ? String(row.role) : undefined,
          bio: row.bio ? String(row.bio) : undefined,
          avatar: row.avatar ? String(row.avatar) : undefined,
        });
        authorsByArticle.set(artId, list);
      }

      for (const row of tagsRes.rows) {
        const artId = String(row.article_id);
        const list = tagsByArticle.get(artId) ?? [];
        list.push({
          language: String(row.language || 'en'),
          slug: String(row.slug),
          name: String(row.name),
        });
        tagsByArticle.set(artId, list);
      }
    }

    return articleRows.map((row) => {
      const articleLanguage = String(row.language || 'en');
      const authors = authorsByArticle.get(String(row.id)) ?? [];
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
        subtitle: String(row.subtitle || ''),
        contentHtml: sanitizeArticleHtml(String(row.content_html || '')),
        rawText: row.raw_text ? String(row.raw_text) : undefined,
        publishedAt: new Date(String(row.published_at)),
        updatedAt: row.updated_at ? new Date(String(row.updated_at)) : undefined,
        rubric: {
          language: String(row.rubric_language || articleLanguage),
          slug: String(row.rubric_slug),
          name: String(row.rubric_name),
        },
        genre: String(row.genre || ''),
        source: row.source ? String(row.source) : undefined,
        tags: tagsByArticle.get(String(row.id)) ?? [],
        authors,
        author: fallbackAuthor,
        coverImage: row.cover_image ? String(row.cover_image) : undefined,
        coverCaption: row.cover_caption ? String(row.cover_caption) : undefined,
        featured: Boolean(row.featured),
        breaking: deriveBreaking({
          genre: String(row.genre || ''),
          tags: tagsByArticle.get(String(row.id)) ?? [],
        }),
      };
    });
  }

  private baseSelectSql(includeBody = true): string {
    const bodyCols = includeBody
      ? `a.content_html,
        a.plain_text AS raw_text,`
      : `'' AS content_html,
        NULL AS raw_text,`;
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
        a.genre,
        a.source,
        a.cover_image,
        a.cover_caption,
        a.featured,
        r.slug AS rubric_slug,
        r.name AS rubric_name,
        r.language AS rubric_language
      FROM articles a
      JOIN rubrics r ON r.id = a.rubric_id
    `;
  }

  private searchFromWhereSql(language?: string): string {
    const languageClause = language ? 'a.language = ? AND ' : '';
    return `
      FROM articles a
      JOIN rubrics r ON r.id = a.rubric_id
      LEFT JOIN article_authors aa ON aa.article_id = a.id
      LEFT JOIN authors au ON au.id = aa.author_id
      LEFT JOIN article_tags at ON at.article_id = a.id
      LEFT JOIN tags t ON t.id = at.tag_id
      WHERE ${languageClause}(
        a.title LIKE ? COLLATE NOCASE
        OR a.subtitle LIKE ? COLLATE NOCASE
        OR a.genre LIKE ? COLLATE NOCASE
        OR a.plain_text LIKE ? COLLATE NOCASE
        OR r.name LIKE ? COLLATE NOCASE
        OR au.name LIKE ? COLLATE NOCASE
        OR t.name LIKE ? COLLATE NOCASE
      )
    `;
  }

  async getLatestArticles(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const safePageSize = Math.max(1, pageSize);
    const countRes = language
      ? await this.db.execute({
          sql: 'SELECT COUNT(*) AS total FROM articles WHERE language = ?',
          args: [language],
        })
      : await this.db.execute('SELECT COUNT(*) AS total FROM articles');
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.db.execute({
          sql: `${this.baseSelectSql()} WHERE a.language = ? ORDER BY a.published_at DESC LIMIT ? OFFSET ?`,
          args: [language, safePageSize, offset],
        })
      : await this.db.execute({
          sql: `${this.baseSelectSql()} ORDER BY a.published_at DESC LIMIT ? OFFSET ?`,
          args: [safePageSize, offset],
        });

    return {
      items: await this.hydrateArticles(rowsRes.rows),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  async getArticleBySlug(slug: string, language?: string): Promise<Article | null> {
    const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
    const res = language
      ? await this.db.execute({
          sql: `${this.baseSelectSql()} WHERE a.slug = ? AND a.language = ? LIMIT 1`,
          args: [cleanSlug, language],
        })
      : await this.db.execute({
          sql: `${this.baseSelectSql()} WHERE a.slug = ? LIMIT 1`,
          args: [cleanSlug],
        });
    const hydrated = await this.hydrateArticles(res.rows);
    return hydrated[0] ?? null;
  }

  async getAuthors(language?: string): Promise<Author[]> {
    const res = language
      ? await this.db.execute({
          sql: `
            SELECT
              au.id,
              au.language,
              au.slug,
              au.name,
              au.role,
              au.bio,
              au.avatar,
              COUNT(aa.article_id) AS article_count
            FROM authors au
            JOIN article_authors aa ON aa.author_id = au.id
            WHERE au.language = ?
            GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
            ORDER BY article_count DESC, au.name ASC
          `,
          args: [language],
        })
      : await this.db.execute(`
          SELECT
            au.id,
            au.language,
            au.slug,
            au.name,
            au.role,
            au.bio,
            au.avatar,
            COUNT(aa.article_id) AS article_count
          FROM authors au
          LEFT JOIN article_authors aa ON aa.author_id = au.id
          GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
          ORDER BY article_count DESC, au.name ASC
        `);

    return res.rows
      .map((row) => ({
        id: String(row.id),
        language: String(row.language || 'en'),
        slug: String(row.slug),
        name: String(row.name),
        role: row.role ? String(row.role) : undefined,
        bio: row.bio ? String(row.bio) : undefined,
        avatar: row.avatar ? String(row.avatar) : undefined,
        _count: Number(row.article_count ?? 0),
      }))
      .sort((a, b) => b._count - a._count || a.name.localeCompare(b.name, 'ru'))
      .map(({ _count: _ignored, ...author }) => author);
  }

  async getAuthorsPaginated(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<AuthorWithCount>> {
    const safePageSize = Math.max(1, pageSize);

    const countRes = language
      ? await this.db.execute({
          sql: `
            SELECT COUNT(*) AS total FROM (
              SELECT au.id
              FROM authors au
              JOIN article_authors aa ON aa.author_id = au.id
              WHERE au.language = ?
              GROUP BY au.id
            )
          `,
          args: [language],
        })
      : await this.db.execute('SELECT COUNT(*) AS total FROM authors');
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.db.execute({
          sql: `
            SELECT
              au.id,
              au.language,
              au.slug,
              au.name,
              au.role,
              au.bio,
              au.avatar,
              COUNT(aa.article_id) AS article_count
            FROM authors au
            JOIN article_authors aa ON aa.author_id = au.id
            WHERE au.language = ?
            GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
            ORDER BY article_count DESC, au.name ASC
            LIMIT ? OFFSET ?
          `,
          args: [language, safePageSize, offset],
        })
      : await this.db.execute({
          sql: `
            SELECT
              au.id,
              au.language,
              au.slug,
              au.name,
              au.role,
              au.bio,
              au.avatar,
              COUNT(aa.article_id) AS article_count
            FROM authors au
            LEFT JOIN article_authors aa ON aa.author_id = au.id
            GROUP BY au.id, au.language, au.slug, au.name, au.role, au.bio, au.avatar
            ORDER BY article_count DESC, au.name ASC
            LIMIT ? OFFSET ?
          `,
          args: [safePageSize, offset],
        });

    const items: AuthorWithCount[] = rowsRes.rows.map((row) => ({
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
    const authorRes = language
      ? await this.db.execute({
          sql: 'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = ? AND language = ? LIMIT 1',
          args: [slug, language],
        })
      : await this.db.execute({
          sql: 'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = ? LIMIT 1',
          args: [slug],
        });
    const authorRow = authorRes.rows[0];
    if (!authorRow) return null;

    const author: Author = {
      id: String(authorRow.id),
      language: String(authorRow.language || 'en'),
      slug: String(authorRow.slug),
      name: String(authorRow.name),
      role: authorRow.role ? String(authorRow.role) : undefined,
      bio: authorRow.bio ? String(authorRow.bio) : undefined,
      avatar: authorRow.avatar ? String(authorRow.avatar) : undefined,
    };

    const artRes = language
      ? await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            JOIN article_authors aa ON aa.article_id = a.id
            WHERE aa.author_id = ? AND a.language = ?
            ORDER BY a.published_at DESC
          `,
          args: [String(authorRow.id), language],
        })
      : await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            JOIN article_authors aa ON aa.article_id = a.id
            WHERE aa.author_id = ?
            ORDER BY a.published_at DESC
          `,
          args: [String(authorRow.id)],
        });

    const articles = await this.hydrateArticles(artRes.rows);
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
      ? await this.db.execute({
          sql: 'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = ? AND language = ? LIMIT 1',
          args: [slug, language],
        })
      : await this.db.execute({
          sql: 'SELECT id, language, slug, name, role, bio, avatar FROM authors WHERE slug = ? LIMIT 1',
          args: [slug],
        });
    const authorRow = authorRes.rows[0];
    if (!authorRow) return null;

    const author: Author = {
      id: String(authorRow.id),
      language: String(authorRow.language || 'en'),
      slug: String(authorRow.slug),
      name: String(authorRow.name),
      role: authorRow.role ? String(authorRow.role) : undefined,
      bio: authorRow.bio ? String(authorRow.bio) : undefined,
      avatar: authorRow.avatar ? String(authorRow.avatar) : undefined,
    };

    const countRes = language
      ? await this.db.execute({
          sql: `
            SELECT COUNT(*) AS total
            FROM article_authors aa
            JOIN articles a ON a.id = aa.article_id
            WHERE aa.author_id = ? AND a.language = ?
          `,
          args: [String(authorRow.id), language],
        })
      : await this.db.execute({
          sql: 'SELECT COUNT(*) AS total FROM article_authors WHERE author_id = ?',
          args: [String(authorRow.id)],
        });
    const total = Number(countRes.rows[0]?.total ?? 0);
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const artRes = language
      ? await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            JOIN article_authors aa ON aa.article_id = a.id
            WHERE aa.author_id = ? AND a.language = ?
            ORDER BY a.published_at DESC
            LIMIT ? OFFSET ?
          `,
          args: [String(authorRow.id), language, safePageSize, offset],
        })
      : await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            JOIN article_authors aa ON aa.article_id = a.id
            WHERE aa.author_id = ?
            ORDER BY a.published_at DESC
            LIMIT ? OFFSET ?
          `,
          args: [String(authorRow.id), safePageSize, offset],
        });

    const items = await this.hydrateArticles(artRes.rows);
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
      ? await this.db.execute({
          sql: `
            SELECT r.language, r.slug, r.name, COUNT(a.id) AS count
            FROM rubrics r
            JOIN articles a ON a.rubric_id = r.id
            WHERE r.language = ?
            GROUP BY r.id, r.language, r.slug, r.name
            HAVING count > 0
            ORDER BY count DESC, r.name ASC
          `,
          args: [language],
        })
      : await this.db.execute(`
          SELECT r.language, r.slug, r.name, COUNT(a.id) AS count
          FROM rubrics r
          LEFT JOIN articles a ON a.rubric_id = r.id
          GROUP BY r.id, r.language, r.slug, r.name
          HAVING count > 0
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
      ? await this.db.execute({
          sql: `
            SELECT t.language, t.slug, t.name, COUNT(at.article_id) AS count
            FROM tags t
            JOIN article_tags at ON at.tag_id = t.id
            WHERE t.language = ?
            GROUP BY t.id, t.language, t.slug, t.name
            HAVING count > 0
            ORDER BY count DESC, t.name ASC
          `,
          args: [language],
        })
      : await this.db.execute(`
          SELECT t.language, t.slug, t.name, COUNT(at.article_id) AS count
          FROM tags t
          LEFT JOIN article_tags at ON at.tag_id = t.id
          GROUP BY t.id, t.language, t.slug, t.name
          HAVING count > 0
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
      ? await this.db.execute({
          sql: 'SELECT id, language, slug, name FROM rubrics WHERE slug = ? AND language = ? LIMIT 1',
          args: [rubricSlug, language],
        })
      : await this.db.execute({
          sql: 'SELECT id, language, slug, name FROM rubrics WHERE slug = ? LIMIT 1',
          args: [rubricSlug],
        });
    const rubricRow = rubricRes.rows[0];
    if (!rubricRow) return null;

    const rubric: Rubric = {
      language: String(rubricRow.language || 'en'),
      slug: String(rubricRow.slug),
      name: String(rubricRow.name),
    };

    const countRes = language
      ? await this.db.execute({
          sql: 'SELECT COUNT(*) AS total FROM articles WHERE rubric_id = ? AND language = ?',
          args: [String(rubricRow.id), language],
        })
      : await this.db.execute({
          sql: 'SELECT COUNT(*) AS total FROM articles WHERE rubric_id = ?',
          args: [String(rubricRow.id)],
        });
    const total = Number(countRes.rows[0]?.total ?? 0);
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.db.execute({
          sql: `${this.baseSelectSql()} WHERE a.rubric_id = ? AND a.language = ? ORDER BY a.published_at DESC LIMIT ? OFFSET ?`,
          args: [String(rubricRow.id), language, safePageSize, offset],
        })
      : await this.db.execute({
          sql: `${this.baseSelectSql()} WHERE a.rubric_id = ? ORDER BY a.published_at DESC LIMIT ? OFFSET ?`,
          args: [String(rubricRow.id), safePageSize, offset],
        });

    return {
      rubric,
      result: {
        items: await this.hydrateArticles(rowsRes.rows),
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
      ? await this.db.execute({
          sql: 'SELECT id, language, slug, name FROM tags WHERE slug = ? AND language = ? LIMIT 1',
          args: [tagSlug, language],
        })
      : await this.db.execute({
          sql: 'SELECT id, language, slug, name FROM tags WHERE slug = ? LIMIT 1',
          args: [tagSlug],
        });
    const tagRow = tagRes.rows[0];
    if (!tagRow) return null;

    const tag: Tag = {
      language: String(tagRow.language || 'en'),
      slug: String(tagRow.slug),
      name: String(tagRow.name),
    };

    const countRes = language
      ? await this.db.execute({
          sql: `
            SELECT COUNT(*) AS total
            FROM article_tags at
            JOIN articles a ON a.id = at.article_id
            WHERE at.tag_id = ? AND a.language = ?
          `,
          args: [String(tagRow.id), language],
        })
      : await this.db.execute({
          sql: 'SELECT COUNT(*) AS total FROM article_tags WHERE tag_id = ?',
          args: [String(tagRow.id)],
        });
    const total = Number(countRes.rows[0]?.total ?? 0);
    if (!total) return null;

    const safePageSize = Math.max(1, pageSize);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            JOIN article_tags at ON at.article_id = a.id
            WHERE at.tag_id = ? AND a.language = ?
            ORDER BY a.published_at DESC
            LIMIT ? OFFSET ?
          `,
          args: [String(tagRow.id), language, safePageSize, offset],
        })
      : await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            JOIN article_tags at ON at.article_id = a.id
            WHERE at.tag_id = ?
            ORDER BY a.published_at DESC
            LIMIT ? OFFSET ?
          `,
          args: [String(tagRow.id), safePageSize, offset],
        });

    return {
      tag,
      result: {
        items: await this.hydrateArticles(rowsRes.rows),
        total,
        page: safePage,
        pageSize: safePageSize,
        totalPages,
      },
    };
  }

  async getArchiveYears(language?: string): Promise<{ year: number; count: number }[]> {
    const res = language
      ? await this.db.execute({
          sql: `
            SELECT
              CAST(strftime('%Y', published_at) AS INTEGER) AS year,
              COUNT(*) AS count
            FROM articles
            WHERE language = ?
            GROUP BY year
            ORDER BY year DESC
          `,
          args: [language],
        })
      : await this.db.execute(`
          SELECT
            CAST(strftime('%Y', published_at) AS INTEGER) AS year,
            COUNT(*) AS count
          FROM articles
          GROUP BY year
          ORDER BY year DESC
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
    const yearStr = String(year);
    const countRes = language
      ? await this.db.execute({
          sql: `SELECT COUNT(*) AS total FROM articles WHERE strftime('%Y', published_at) = ? AND language = ?`,
          args: [yearStr, language],
        })
      : await this.db.execute({
          sql: `SELECT COUNT(*) AS total FROM articles WHERE strftime('%Y', published_at) = ?`,
          args: [yearStr],
        });
    const total = Number(countRes.rows[0]?.total ?? 0);
    const safePageSize = Math.max(1, pageSize);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = language
      ? await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            WHERE strftime('%Y', a.published_at) = ? AND a.language = ?
            ORDER BY a.published_at DESC
            LIMIT ? OFFSET ?
          `,
          args: [yearStr, language, safePageSize, offset],
        })
      : await this.db.execute({
          sql: `
            ${this.baseSelectSql()}
            WHERE strftime('%Y', a.published_at) = ?
            ORDER BY a.published_at DESC
            LIMIT ? OFFSET ?
          `,
          args: [yearStr, safePageSize, offset],
        });

    return {
      items: await this.hydrateArticles(rowsRes.rows),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  async searchArticles(query: string, language?: string): Promise<Article[]> {
    const q = query.trim();
    if (!q) return [];
    const pattern = `%${q}%`;
    const args = language
      ? [language, pattern, pattern, pattern, pattern, pattern, pattern, pattern]
      : [pattern, pattern, pattern, pattern, pattern, pattern, pattern];

    const res = await this.db.execute({
      sql: `
        SELECT DISTINCT
          a.id,
          a.language,
          a.slug,
          a.title,
          a.subtitle,
          a.content_html,
          a.plain_text AS raw_text,
          a.published_at,
          a.updated_at,
          a.genre,
          a.source,
          a.cover_image,
          a.cover_caption,
          a.featured,
          r.slug AS rubric_slug,
          r.name AS rubric_name
        ${this.searchFromWhereSql(language)}
        ORDER BY a.published_at DESC
      `,
      args,
    });

    return this.hydrateArticles(res.rows);
  }

  async searchArticlesPaginated(
    query: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const q = query.trim();
    const safePageSize = Math.max(1, pageSize);

    if (!q) {
      return {
        items: [],
        total: 0,
        page: 1,
        pageSize: safePageSize,
        totalPages: 1,
      };
    }

    const pattern = `%${q}%`;
    const args = language
      ? [language, pattern, pattern, pattern, pattern, pattern, pattern, pattern]
      : [pattern, pattern, pattern, pattern, pattern, pattern, pattern];

    const countRes = await this.db.execute({
      sql: `SELECT COUNT(DISTINCT a.id) AS total ${this.searchFromWhereSql(language)}`,
      args,
    });
    const total = Number(countRes.rows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const offset = (safePage - 1) * safePageSize;

    const rowsRes = await this.db.execute({
      sql: `
        SELECT DISTINCT
          a.id,
          a.language,
          a.slug,
          a.title,
          a.subtitle,
          a.content_html,
          a.plain_text AS raw_text,
          a.published_at,
          a.updated_at,
          a.genre,
          a.source,
          a.cover_image,
          a.cover_caption,
          a.featured,
          r.slug AS rubric_slug,
          r.name AS rubric_name
        ${this.searchFromWhereSql(language)}
        ORDER BY a.published_at DESC
        LIMIT ? OFFSET ?
      `,
      args: [...args, safePageSize, offset],
    });

    return {
      items: await this.hydrateArticles(rowsRes.rows),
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
    const select = this.baseSelectSql(includeBody);
    const args: Array<string | number> = [];
    let sql = select;
    if (language) {
      sql += ' WHERE a.language = ?';
      args.push(language);
    }
    sql += ' ORDER BY a.published_at DESC';
    if (limit != null) {
      sql += ' LIMIT ?';
      args.push(limit);
    }
    const res =
      args.length > 0 ? await this.db.execute({ sql, args }) : await this.db.execute(sql);
    return this.hydrateArticles(res.rows);
  }
}
