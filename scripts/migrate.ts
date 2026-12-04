import 'dotenv/config';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import matter from 'gray-matter';
import { marked } from 'marked';
import { createClient as createLibsqlClient } from '@libsql/client';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import { createD1Client } from '../src/lib/db/d1Client';
import type { SqliteDb, SqliteRow } from '../src/lib/db/sqliteTypes';
import { getEnvFlagPath, loadEnvFile } from '../src/lib/env';
import { splitSqliteStatements } from './splitSqliteStatements';
import {
  normalizeAssetHref,
  splitAuthorsWithRoles,
  splitDelimitedField,
} from '../src/lib/frontmatter';
import { localeCodes, type LocaleCode } from '../src/config';
import {
  defaultAuthorName,
  defaultRubricName,
  defaultRubricSlug,
} from '../src/lib/contentFallbacks';
import { getConfiguredMarkdownRoots } from '../src/lib/db/markdown';
import { toSlug } from '../src/lib/translit';

/** Markdown roots: `PRIVATE_MARKDOWN_ARTICLES_DIR` or per-locale `markdownArticlesDir`. */
function getConfiguredArticlesDirs(): Array<{ locale: LocaleCode; dir: string }> {
  return getConfiguredMarkdownRoots().map((root) => {
    const locale = (localeCodes as readonly string[]).includes(root.language)
      ? (root.language as LocaleCode)
      : localeCodes[0];
    return { locale, dir: root.dir };
  });
}

const POSTGRES_SCHEMA_FILE = path.resolve(process.cwd(), 'scripts/schema.postgres.sql');
const D1_SCHEMA_FILE = path.resolve(process.cwd(), 'scripts/schema.d1.sql');
const SQLITE_SCHEMA_FILE = path.resolve(process.cwd(), 'scripts/schema.sqlite.sql');

const POSTGRES_SCHEMA_FALLBACK_SQL = `
CREATE TABLE IF NOT EXISTS rubrics (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  plain_text TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ,
  year INTEGER NOT NULL DEFAULT 0,
  rubric_id TEXT REFERENCES rubrics(id) ON DELETE SET NULL,
  genre TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  cover_caption TEXT,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS article_authors (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, author_id)
);

CREATE TABLE IF NOT EXISTS article_tags (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_articles_published_at_desc
  ON articles (published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_year_desc
  ON articles (year DESC);

CREATE INDEX IF NOT EXISTS idx_articles_language_year_desc
  ON articles (language, year DESC);

CREATE INDEX IF NOT EXISTS idx_articles_rubric_published_desc
  ON articles (rubric_id, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_article_authors_author_id
  ON article_authors (author_id);

CREATE INDEX IF NOT EXISTS idx_article_authors_article_pos
  ON article_authors (article_id, position ASC);

CREATE INDEX IF NOT EXISTS idx_article_tags_tag_id
  ON article_tags (tag_id);

CREATE INDEX IF NOT EXISTS idx_rubrics_language
  ON rubrics (language);

CREATE INDEX IF NOT EXISTS idx_authors_language
  ON authors (language);

CREATE INDEX IF NOT EXISTS idx_tags_language
  ON tags (language);
`;

loadEnvFile(getEnvFlagPath());

interface ParsedEntity {
  id: string;
  language: string;
  slug: string;
  name: string;
}

interface ParsedAuthor extends ParsedEntity {
  role: string;
  bio: string;
  avatar: string | null;
}

interface ParsedArticle {
  id: string;
  language: string;
  slug: string;
  source: string;
  title: string;
  subtitle: string;
  contentHtml: string;
  plainText: string;
  publishedAt: string;
  updatedAt: string | null;
  rubric: ParsedEntity;
  genre: string;
  tags: ParsedEntity[];
  authors: ParsedAuthor[];
  coverImage: string | null;
  coverCaption: string | null;
  featured: boolean;
}

interface MigrationStats {
  inserted: number;
  updated: number;
  skipped: number;
  /** Per-article SQL failures that were logged and skipped. */
  errors: number;
}

interface MigrationOptions {
  skipExisting: boolean;
}

function shouldSkipExistingArticles(): boolean {
  if (process.argv.includes('--skip-existing')) return true;
  const envVal = (process.env.PRIVATE_SKIP_EXISTING || '').trim().toLowerCase();
  return envVal === '1' || envVal === 'true' || envVal === 'yes';
}

function shouldLogProgress(index: number, total: number, step = 50): boolean {
  if (total <= 50) return true;
  return index === 1 || index === total || index % step === 0;
}

function formatProgressPrefix(current: number, total: number): string {
  const pct = total > 0 ? Math.round((current / total) * 100) : 100;
  return `[${current}/${total} · ${pct}%]`;
}

function formatDurationMs(durationMs: number): string {
  if (durationMs < 1000) return `${Math.round(durationMs)} мс`;
  return `${(durationMs / 1000).toFixed(2)} с`;
}

function formatStatsSummary(stats: MigrationStats): string {
  const errors =
    stats.errors > 0 ? `, ошибок: ${stats.errors}` : '';
  return `новых: ${stats.inserted}, обновлено: ${stats.updated}, пропущено: ${stats.skipped}${errors}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** UTC calendar year from an ISO timestamp (archive denormalized column). */
function publicationYearFromIso(iso: string): number {
  const year = new Date(iso).getUTCFullYear();
  return Number.isFinite(year) ? year : 0;
}

function isSqliteConstraintError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return (
    message.includes('unique constraint') ||
    message.includes('sqlite_constraint') ||
    message.includes('constraint failed') ||
    message.includes('foreign key constraint') ||
    message.includes('duplicate key')
  );
}

type SqliteStmt = { sql: string; args?: Array<string | number | null> };

/** Run statements as one batch when possible (D1/libsql). D1 rejects BEGIN/COMMIT SQL. */
async function executeSqliteBatch(db: SqliteDb, stmts: SqliteStmt[]): Promise<void> {
  if (stmts.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(stmts);
    return;
  }
  for (const stmt of stmts) {
    await db.execute(stmt);
  }
}

function buildAuthorLinkStmts(
  articleId: string,
  authorLinks: Array<{ id: string; position: number }>
): SqliteStmt[] {
  const stmts: SqliteStmt[] = [
    { sql: 'DELETE FROM article_authors WHERE article_id = ?', args: [articleId] },
  ];
  for (const link of authorLinks) {
    stmts.push({
      sql: 'INSERT OR IGNORE INTO article_authors (article_id, author_id, position) VALUES (?, ?, ?)',
      args: [articleId, link.id, link.position],
    });
  }
  return stmts;
}

function buildTagLinkStmts(articleId: string, tagIds: string[]): SqliteStmt[] {
  const stmts: SqliteStmt[] = [
    { sql: 'DELETE FROM article_tags WHERE article_id = ?', args: [articleId] },
  ];
  if (tagIds.length === 0) return stmts;

  // D1: max 100 bound params — keep headroom ((id, tag) pairs).
  const chunkSize = 40;
  for (let i = 0; i < tagIds.length; i += chunkSize) {
    const chunk = tagIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '(?, ?)').join(', ');
    const args = chunk.flatMap((tagId) => [articleId, tagId]);
    stmts.push({
      sql: `INSERT OR IGNORE INTO article_tags (article_id, tag_id) VALUES ${placeholders}`,
      args,
    });
  }
  return stmts;
}

/** Article row + author/tag links in one batch (atomic on D1/libsql batch). */
async function upsertArticleWithLinks(
  db: SqliteDb,
  input: {
    articleId: string;
    article: ParsedArticle;
    rubricId: string;
    authorLinks: Array<{ id: string; position: number }>;
    tagIds: string[];
  }
): Promise<void> {
  const { articleId, article, rubricId, authorLinks, tagIds } = input;
  const stmts: SqliteStmt[] = [
    {
      sql: `
        INSERT INTO articles (
          id, language, slug, source, title, subtitle, content_html, plain_text,
          published_at, updated_at, year, rubric_id, genre,
          cover_image, cover_caption, featured
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(language, slug) DO UPDATE SET
          source = excluded.source,
          title = excluded.title,
          subtitle = excluded.subtitle,
          content_html = excluded.content_html,
          plain_text = excluded.plain_text,
          published_at = excluded.published_at,
          updated_at = excluded.updated_at,
          year = excluded.year,
          rubric_id = excluded.rubric_id,
          genre = excluded.genre,
          cover_image = excluded.cover_image,
          cover_caption = excluded.cover_caption,
          featured = excluded.featured
      `,
      args: [
        articleId,
        article.language,
        article.slug,
        article.source,
        article.title,
        article.subtitle,
        article.contentHtml,
        article.plainText,
        article.publishedAt,
        article.updatedAt,
        publicationYearFromIso(article.publishedAt),
        rubricId,
        article.genre,
        article.coverImage,
        article.coverCaption,
        article.featured ? 1 : 0,
      ],
    },
    ...buildAuthorLinkStmts(articleId, authorLinks),
    ...buildTagLinkStmts(articleId, tagIds),
  ];

  await executeSqliteBatch(db, stmts);
}

function wrapLibsqlAsSqliteDb(client: {
  execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: unknown[] }>;
  batch: (
    stmts: Array<string | { sql: string; args?: unknown[] }>,
    mode?: string
  ) => Promise<Array<{ rows: unknown[] }>>;
}): SqliteDb {
  return {
    async execute(stmt) {
      const result =
        typeof stmt === 'string'
          ? await client.execute(stmt)
          : await client.execute({ sql: stmt.sql, args: stmt.args ?? [] });
      return { rows: result.rows as SqliteRow[] };
    },
    async batch(stmts) {
      const prepared = stmts.map((stmt) =>
        typeof stmt === 'string' ? stmt : { sql: stmt.sql, args: stmt.args ?? [] }
      );
      const results = await client.batch(prepared, 'write');
      return results.map((result) => ({
        rows: result.rows as SqliteRow[],
      }));
    },
  };
}

function deterministicUuid(input: string): string {
  const hex = createHash('sha256').update(input).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const renderer = new marked.Renderer();
renderer.image = ({ href, title, text }) => {
  const src = normalizeAssetHref(href) || href || '';
  const caption = title ? `<figcaption>${title}</figcaption>` : '';
  return `<figure><img src="${src}" alt="${text || ''}" loading="lazy" />${caption}</figure>`;
};
marked.use({ renderer });

function parseRubricField(rawRubric: unknown, language: string): ParsedEntity {
  const name = (typeof rawRubric === 'string' && rawRubric.trim()) || defaultRubricName(language);
  const slug = toSlug(name) || defaultRubricSlug(language);
  return {
    id: deterministicUuid(`rubric:${language}:${slug}`),
    language,
    slug,
    name,
  };
}

function parseAuthorsField(rawAuthors: unknown, language: string): ParsedAuthor[] {
  const entries = splitAuthorsWithRoles(rawAuthors);
  const effectiveEntries =
    entries.length > 0 ? entries : [{ name: defaultAuthorName(language), role: undefined }];

  return effectiveEntries.map((entry, idx) => {
    const slug = toSlug(entry.name) || `author-${idx + 1}`;
    return {
      id: deterministicUuid(`author:${language}:${slug}`),
      language,
      slug,
      name: entry.name,
      role: entry.role ?? '',
      bio: '',
      avatar: null,
    };
  });
}

function parseTagsField(rawTags: unknown, language: string): ParsedEntity[] {
  const names = splitDelimitedField(rawTags);
  const bySlug = new Map<string, ParsedEntity>();
  names.forEach((name, idx) => {
    const slug = toSlug(name) || `tag-${idx + 1}`;
    if (bySlug.has(slug)) return;
    bySlug.set(slug, {
      id: deterministicUuid(`tag:${language}:${slug}`),
      language,
      slug,
      name,
    });
  });
  return [...bySlug.values()];
}

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}

/**
 * Resolve author FKs in original list order. Keep the first occurrence of each
 * author id and its original index as `position` (do not densify after dedupe).
 */
function resolveAuthorLinks(
  authors: ParsedAuthor[],
  authorIdByKey: Map<string, string>
): Array<{ id: string; position: number }> {
  const seen = new Set<string>();
  const links: Array<{ id: string; position: number }> = [];
  for (let position = 0; position < authors.length; position++) {
    const author = authors[position];
    const id = authorIdByKey.get(entityKey(author.language, author.slug)) ?? author.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    links.push({ id, position });
  }
  return links;
}

function entityKey(language: string, slug: string): string {
  return `${language}:${slug}`;
}

function buildSlugFromFilePath(fullFilePath: string, articlesDir: string): string {
  const rel = path.relative(articlesDir, fullFilePath);
  return rel
    .replace(/\.md$/i, '')
    .split(path.sep)
    .join('/')
    .replace(/^\/+|\/+$/g, '');
}

function stripMarkdownToPlainText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function collectMarkdownFiles(dir: string): Promise<string[]> {
  if (!fsSync.existsSync(dir)) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectMarkdownFiles(fullPath)));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      files.push(fullPath);
    }
  }

  return files;
}

async function readMarkdownArticles(): Promise<ParsedArticle[]> {
  const startTime = performance.now();
  const roots = getConfiguredArticlesDirs();
  const queued: Array<{ locale: LocaleCode; dir: string; filePath: string }> = [];

  for (const { locale, dir } of roots) {
    const mdFiles = await collectMarkdownFiles(dir);
    console.log(
      `[${locale}] markdownArticlesDir=${dir} — файлов: ${mdFiles.length}${
        mdFiles.length === 0 && !fsSync.existsSync(dir) ? ' (каталог отсутствует)' : ''
      }`
    );
    for (const filePath of mdFiles) {
      queued.push({ locale, dir, filePath });
    }
  }

  const total = queued.length;
  const items: ParsedArticle[] = [];
  const seenKeys = new Set<string>();
  let skippedDuplicates = 0;

  console.log(`Найдено Markdown-файлов для обработки: ${total}`);

  for (let idx = 0; idx < total; idx++) {
    const { locale, dir, filePath } = queued[idx];
    const current = idx + 1;
    const raw = await fs.readFile(filePath, 'utf-8');
    const { data, content } = matter(raw);

    const slug = buildSlugFromFilePath(filePath, dir);
    const language = locale;
    const key = `${language}:${slug}`;
    if (seenKeys.has(key)) {
      skippedDuplicates += 1;
      console.log(`${formatProgressPrefix(current, total)} Пропущен дубликат «${key}»`);
      continue;
    }
    seenKeys.add(key);

    const rubric = parseRubricField(data.rubric, language);
    const authors = parseAuthorsField(data.authors, language);
    const tags = parseTagsField(data.tags, language);
    const contentHtml = await marked.parse(content);
    const plainText = stripMarkdownToPlainText(content);

    const rawDate = data.date || data.publishedAt;
    const publishedDate = rawDate ? new Date(String(rawDate)) : new Date(0);
    const updatedDate = data.updatedAt ? new Date(String(data.updatedAt)) : null;

    items.push({
      id: deterministicUuid(`article:${key}`),
      language,
      slug,
      source: data.source ? String(data.source).trim() : '',
      title: String(data.title || slug),
      subtitle: String(data.subtitle || ''),
      contentHtml,
      plainText,
      publishedAt: publishedDate.toISOString(),
      updatedAt: updatedDate ? updatedDate.toISOString() : null,
      rubric,
      genre: String(data.genre || '').trim(),
      tags,
      authors,
      coverImage: normalizeAssetHref(data.coverImage) ?? null,
      coverCaption: data.coverCaption ? String(data.coverCaption).trim() : null,
      featured: Boolean(data.featured),
    });

    if (shouldLogProgress(current, total)) {
      console.log(`${formatProgressPrefix(current, total)} [${locale}] Обработан файл: ${slug}`);
    }
  }

  console.log(
    `Чтение и парсинг Markdown завершены за ${formatDurationMs(performance.now() - startTime)}: статей — ${items.length}${
      skippedDuplicates > 0 ? `, дубликатов пропущено — ${skippedDuplicates}` : ''
    }`
  );

  return items;
}

function collectUniqueEntities(articles: ParsedArticle[]) {
  const uniqueRubrics = new Map<string, ParsedEntity>();
  const uniqueAuthors = new Map<string, ParsedAuthor>();
  const uniqueTags = new Map<string, ParsedEntity>();

  for (const article of articles) {
    uniqueRubrics.set(entityKey(article.rubric.language, article.rubric.slug), article.rubric);
    for (const author of article.authors) {
      const key = entityKey(author.language, author.slug);
      const existing = uniqueAuthors.get(key);
      if (!existing) {
        uniqueAuthors.set(key, author);
      } else if (!existing.role && author.role) {
        uniqueAuthors.set(key, { ...existing, role: author.role });
      }
    }
    for (const tag of article.tags) {
      uniqueTags.set(entityKey(tag.language, tag.slug), tag);
    }
  }

  return { uniqueRubrics, uniqueAuthors, uniqueTags };
}

async function loadPostgresSchemaSql(): Promise<string> {
  if (fsSync.existsSync(POSTGRES_SCHEMA_FILE)) {
    return fs.readFile(POSTGRES_SCHEMA_FILE, 'utf-8');
  }
  return POSTGRES_SCHEMA_FALLBACK_SQL;
}

function stripPgTrgmStatements(sql: string): string {
  return sql
    .replace(/CREATE EXTENSION IF NOT EXISTS pg_trgm\s*;/gi, '')
    .replace(/CREATE INDEX IF NOT EXISTS[\s\S]*?USING gin[\s\S]*?;/gi, '');
}

async function ensurePostgresSchema(client: {
  query: (sql: string) => Promise<unknown>;
}): Promise<void> {
  const schemaSql = await loadPostgresSchemaSql();

  await client.query('SAVEPOINT pg_schema_init');
  try {
    await client.query(schemaSql);
    await client.query('RELEASE SAVEPOINT pg_schema_init');
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT pg_schema_init');
    await client.query(stripPgTrgmStatements(schemaSql));
    await client.query('RELEASE SAVEPOINT pg_schema_init');
  }

  // Upgrade older installs that created dictionaries without `language`.
  for (const table of ['rubrics', 'authors', 'tags'] as const) {
    await client.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'en'`
    );
  }

  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS year INTEGER NOT NULL DEFAULT 0`
  );
  await client.query(`
    UPDATE articles
    SET year = COALESCE(EXTRACT(YEAR FROM published_at AT TIME ZONE 'UTC')::int, 0)
    WHERE year = 0
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_articles_year_desc ON articles (year DESC)`);
  await client.query(
    `CREATE INDEX IF NOT EXISTS idx_articles_language_year_desc ON articles (language, year DESC)`
  );
}

async function ensureSqliteDictionaryLanguage(db: {
  execute: (stmt: { sql: string; args?: unknown[] } | string) => Promise<unknown>;
}): Promise<void> {
  for (const table of ['rubrics', 'authors', 'tags'] as const) {
    try {
      await db.execute(`ALTER TABLE ${table} ADD COLUMN language TEXT NOT NULL DEFAULT 'en'`);
    } catch {
      // Column already exists.
    }
  }
}

/**
 * D1: never UPDATE the whole corpus in one statement (CPU limit), and never fire
 * huge batches without pacing (10s resource window / "DB is overloaded").
 */
const YEAR_BACKFILL_PAGE_SIZE = 40;
/** Pause between successful year-backfill pages (D1 REST rate / resource window). */
const YEAR_BACKFILL_PAGE_DELAY_MS = 400;
const YEAR_BACKFILL_MAX_RETRIES = 6;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isD1TransientError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return (
    message.includes('cpu time limit') ||
    message.includes('overloaded') ||
    message.includes('too many resources') ||
    message.includes('code was updated') ||
    message.includes('network connection lost') ||
    message.includes('d1_error') ||
    message.includes('429') ||
    message.includes('rate limit')
  );
}

async function withD1Retry<T>(
  label: string,
  op: string,
  run: () => Promise<T>
): Promise<T> {
  let attempt = 0;
  let delayMs = 1000;
  for (;;) {
    try {
      return await run();
    } catch (error) {
      attempt += 1;
      if (!isD1TransientError(error) || attempt > YEAR_BACKFILL_MAX_RETRIES) throw error;
      console.warn(
        `[${label}] ${op}: ${errorMessage(error)} — retry ${attempt}/${YEAR_BACKFILL_MAX_RETRIES} in ${delayMs}ms`
      );
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, 15000);
    }
  }
}

async function backfillArticlesYearPage(db: SqliteDb, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  // One statement per page — far cheaper than N single-row UPDATEs in a batch.
  const placeholders = ids.map(() => '?').join(', ');
  try {
    await db.execute({
      sql: `
        UPDATE articles
        SET year = COALESCE(CAST(strftime('%Y', published_at) AS INTEGER), 0)
        WHERE id IN (${placeholders})
      `,
      args: ids,
    });
  } catch (error) {
    if (!isD1TransientError(error) || ids.length === 1) throw error;
    const mid = Math.ceil(ids.length / 2);
    await backfillArticlesYearPage(db, ids.slice(0, mid));
    await sleep(YEAR_BACKFILL_PAGE_DELAY_MS);
    await backfillArticlesYearPage(db, ids.slice(mid));
  }
}

/** Add/backfill `articles.year` on older SQLite/D1 databases (chunked + paced for D1). */
async function ensureArticlesYearColumn(db: SqliteDb, label: string): Promise<void> {
  try {
    await db.execute('ALTER TABLE articles ADD COLUMN year INTEGER NOT NULL DEFAULT 0');
    console.log(`[${label}] Added articles.year column`);
  } catch {
    // Column already exists.
  }

  let hitTransient = false;
  try {
    const pendingRes = await withD1Retry(label, 'year pending count', () =>
      db.execute(`
        SELECT COUNT(*) AS total
        FROM articles
        WHERE year IS NULL OR year = 0
      `)
    );
    const pendingTotal = Number(pendingRes.rows[0]?.total ?? 0);
    if (pendingTotal === 0) {
      console.log(`[${label}] articles.year already backfilled — skip`);
    } else {
      console.log(
        `[${label}] articles.year backfill: ${pendingTotal} rows (chunks of ${YEAR_BACKFILL_PAGE_SIZE}, ${YEAR_BACKFILL_PAGE_DELAY_MS}ms pace)`
      );

      // Keyset scan so corrupt published_at (year stays 0) cannot loop forever.
      // Indexes are created AFTER backfill so each UPDATE does not maintain year indexes.
      let done = 0;
      let afterId = '';
      for (;;) {
        const page = await withD1Retry(label, 'year backfill select', () =>
          afterId === ''
            ? db.execute({
                sql: `
                  SELECT id
                  FROM articles
                  WHERE year IS NULL OR year = 0
                  ORDER BY id
                  LIMIT ?
                `,
                args: [YEAR_BACKFILL_PAGE_SIZE],
              })
            : db.execute({
                sql: `
                  SELECT id
                  FROM articles
                  WHERE (year IS NULL OR year = 0) AND id > ?
                  ORDER BY id
                  LIMIT ?
                `,
                args: [afterId, YEAR_BACKFILL_PAGE_SIZE],
              })
        );
        if (!page.rows.length) break;

        const ids = page.rows.map((row) => String(row.id));
        await withD1Retry(label, 'year backfill update', () =>
          backfillArticlesYearPage(db, ids)
        );
        afterId = ids[ids.length - 1];
        done += ids.length;

        if (shouldLogProgress(done, pendingTotal, 500) || done >= pendingTotal) {
          console.log(
            `${formatProgressPrefix(Math.min(done, pendingTotal), pendingTotal)} [${label}] year backfill`
          );
        }

        await sleep(YEAR_BACKFILL_PAGE_DELAY_MS);
      }

      console.log(`[${label}] articles.year backfill done (${done} rows)`);
      if (done >= 1000) {
        console.log(`[${label}] Waiting 8s after large year backfill before continuing…`);
        await sleep(8000);
      }
    }
  } catch (error) {
    hitTransient = isD1TransientError(error);
    console.warn(`[${label}] articles.year backfill skipped: ${errorMessage(error)}`);
  }

  try {
    await withD1Retry(label, 'year indexes', async () => {
      await db.execute('CREATE INDEX IF NOT EXISTS idx_articles_year ON articles(year DESC)');
      await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_articles_language_year ON articles(language, year DESC)'
      );
    });
  } catch (error) {
    hitTransient = hitTransient || isD1TransientError(error);
    console.warn(`[${label}] articles.year indexes skipped: ${errorMessage(error)}`);
  }

  // Let D1's 10s resource window cool down before dictionary/article writes.
  if (hitTransient) {
    console.warn(`[${label}] Waiting 12s after D1 overload before continuing migrate…`);
    await sleep(12000);
  }
}

async function applySqliteSchemaFile(
  db: SqliteDb,
  schemaPath: string,
  label: string
): Promise<void> {
  if (!fsSync.existsSync(schemaPath)) {
    console.warn(`[${label}] Schema file not found: ${schemaPath} — skipping apply`);
    return;
  }
  const raw = await fs.readFile(schemaPath, 'utf-8');
  const statements = splitSqliteStatements(raw);

  console.log(
    `[${label}] Applying schema (${statements.length} statements) from ${path.basename(schemaPath)}...`
  );
  for (const sql of statements) {
    await db.execute(sql);
  }
}

const SQLITE_FTS_MIGRATE_FILE = path.resolve(process.cwd(), 'scripts/migrate-d1-fts.sql');

/** D1 CPU limit: keep FTS backfill batches small (plain_text can be large). */
const FTS_BACKFILL_PAGE_SIZE = 25;

function isD1CpuLimitError(error: unknown): boolean {
  return isD1TransientError(error);
}

async function ensureArticlesFtsSchema(db: SqliteDb, label: string): Promise<void> {
  const probe = await db.execute({
    sql: `
      SELECT 1 AS ok
      FROM sqlite_master
      WHERE type = 'table' AND name = 'articles_fts'
      LIMIT 1
    `,
  });
  if (probe.rows.length) return;

  if (!fsSync.existsSync(SQLITE_FTS_MIGRATE_FILE)) {
    throw new Error('articles_fts missing and migrate-d1-fts.sql not found');
  }

  // Apply DDL/triggers only — never the bulk INSERT…SELECT (hits D1 CPU limits).
  const raw = await fs.readFile(SQLITE_FTS_MIGRATE_FILE, 'utf-8');
  const statements = splitSqliteStatements(raw).filter((sql) => {
    const normalized = sql.replace(/\s+/g, ' ').trim().toUpperCase();
    if (normalized.startsWith('DELETE FROM ARTICLES_FTS')) return false;
    if (normalized.startsWith('INSERT INTO ARTICLES_FTS') && normalized.includes('SELECT')) {
      return false;
    }
    return true;
  });

  console.log(`[${label}] Creating articles_fts (${statements.length} DDL statements)...`);
  for (const sql of statements) {
    await db.execute(sql);
  }
}

async function clearArticlesFts(db: SqliteDb): Promise<void> {
  try {
    // FTS5 special command — cheaper than DELETE FROM on large indexes.
    await db.execute(`INSERT INTO articles_fts(articles_fts) VALUES('delete-all')`);
    return;
  } catch {
    // Fallback: delete in pages by article_id.
  }

  for (;;) {
    const page = await db.execute(
      'SELECT article_id FROM articles_fts LIMIT 50'
    );
    if (!page.rows.length) break;
    await executeSqliteBatch(
      db,
      page.rows.map((row) => ({
        sql: 'DELETE FROM articles_fts WHERE article_id = ?',
        args: [String(row.article_id)],
      }))
    );
  }
}

async function insertFtsPageWithRetry(db: SqliteDb, stmts: SqliteStmt[]): Promise<void> {
  if (stmts.length === 0) return;
  try {
    await executeSqliteBatch(db, stmts);
  } catch (error) {
    if (!isD1CpuLimitError(error) || stmts.length === 1) throw error;
    const mid = Math.ceil(stmts.length / 2);
    await insertFtsPageWithRetry(db, stmts.slice(0, mid));
    await insertFtsPageWithRetry(db, stmts.slice(mid));
  }
}

/**
 * Ensure `articles_fts` exists and matches `articles`.
 * D1: never rebuild the whole corpus in one SQL statement (CPU time limit).
 */
async function rebuildArticlesFts(db: SqliteDb, label: string): Promise<void> {
  try {
    await ensureArticlesFtsSchema(db, label);

    const articlesCountRes = await db.execute('SELECT COUNT(*) AS total FROM articles');
    const articlesTotal = Number(articlesCountRes.rows[0]?.total ?? 0);
    const ftsCountRes = await db.execute('SELECT COUNT(*) AS total FROM articles_fts');
    const ftsTotal = Number(ftsCountRes.rows[0]?.total ?? 0);

    // Article upserts keep FTS in sync via triggers — skip full rebuild when already aligned.
    if (articlesTotal > 0 && ftsTotal === articlesTotal) {
      console.log(
        `[${label}] FTS index already in sync (${articlesTotal} rows) — skip rebuild`
      );
      return;
    }

    console.log(
      `[${label}] FTS rebuild: articles=${articlesTotal}, fts=${ftsTotal} (chunked backfill)`
    );
    await clearArticlesFts(db);

    let done = 0;
    let afterId = '';
    while (done < articlesTotal || articlesTotal === 0) {
      const page =
        afterId === ''
          ? await db.execute({
              sql: `
                SELECT id, language, title, subtitle, genre, plain_text
                FROM articles
                ORDER BY id
                LIMIT ?
              `,
              args: [FTS_BACKFILL_PAGE_SIZE],
            })
          : await db.execute({
              sql: `
                SELECT id, language, title, subtitle, genre, plain_text
                FROM articles
                WHERE id > ?
                ORDER BY id
                LIMIT ?
              `,
              args: [afterId, FTS_BACKFILL_PAGE_SIZE],
            });

      if (!page.rows.length) break;

      const stmts: SqliteStmt[] = page.rows.map((row) => ({
        sql: `
          INSERT INTO articles_fts(article_id, language, title, subtitle, genre, plain_text)
          VALUES (?, ?, ?, ?, ?, ?)
        `,
        args: [
          String(row.id),
          String(row.language ?? 'en'),
          String(row.title ?? ''),
          String(row.subtitle ?? ''),
          String(row.genre ?? ''),
          String(row.plain_text ?? ''),
        ],
      }));

      await insertFtsPageWithRetry(db, stmts);
      afterId = String(page.rows[page.rows.length - 1].id);
      done += page.rows.length;

      if (shouldLogProgress(done, Math.max(articlesTotal, done), 100) || done >= articlesTotal) {
        console.log(
          `${formatProgressPrefix(done, Math.max(articlesTotal, done))} [${label}] FTS backfill`
        );
      }

      if (articlesTotal === 0) break;
    }

    console.log(`[${label}] FTS index ready (${done} rows)`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[${label}] FTS rebuild skipped: ${message}`);
  }
}

async function migrateToSqliteBackend(
  articles: ParsedArticle[],
  options: MigrationOptions,
  db: SqliteDb,
  label: string
): Promise<MigrationStats> {
  const startTime = performance.now();

  await ensureSqliteDictionaryLanguage(db);
  await ensureArticlesYearColumn(db, label);

  const { uniqueRubrics, uniqueAuthors, uniqueTags } = collectUniqueEntities(articles);
  const dictsStart = performance.now();
  console.log(
    `[${label}] Синхронизация справочников: рубрик — ${uniqueRubrics.size}, авторов — ${uniqueAuthors.size}, тегов — ${uniqueTags.size}`
  );

  const rubricIdByKey = new Map<string, string>();
  const authorIdByKey = new Map<string, string>();
  const tagIdByKey = new Map<string, string>();

  for (const rubric of uniqueRubrics.values()) {
    const existing = await db.execute({
      sql: 'SELECT id FROM rubrics WHERE language = ? AND slug = ? LIMIT 1',
      args: [rubric.language, rubric.slug],
    });
    const rubricId = existing.rows[0]?.id ? String(existing.rows[0].id) : rubric.id;

    await db.execute({
      sql: `
        INSERT INTO rubrics (id, language, slug, name)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          language = excluded.language,
          slug = excluded.slug,
          name = excluded.name
      `,
      args: [rubricId, rubric.language, rubric.slug, rubric.name],
    });
    rubricIdByKey.set(entityKey(rubric.language, rubric.slug), rubricId);
  }

  for (const author of uniqueAuthors.values()) {
    const existing = await db.execute({
      sql: 'SELECT id FROM authors WHERE language = ? AND slug = ? LIMIT 1',
      args: [author.language, author.slug],
    });
    const authorId = existing.rows[0]?.id ? String(existing.rows[0].id) : author.id;

    await db.execute({
      sql: `
        INSERT INTO authors (id, language, slug, name, role, bio, avatar)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          language = excluded.language,
          slug = excluded.slug,
          name = excluded.name,
          role = CASE WHEN excluded.role != '' THEN excluded.role ELSE authors.role END,
          bio = CASE WHEN excluded.bio != '' THEN excluded.bio ELSE authors.bio END,
          avatar = COALESCE(excluded.avatar, authors.avatar)
      `,
      args: [
        authorId,
        author.language,
        author.slug,
        author.name,
        author.role,
        author.bio,
        author.avatar,
      ],
    });
    authorIdByKey.set(entityKey(author.language, author.slug), authorId);
  }

  for (const tag of uniqueTags.values()) {
    const existing = await db.execute({
      sql: 'SELECT id FROM tags WHERE language = ? AND slug = ? LIMIT 1',
      args: [tag.language, tag.slug],
    });
    const tagId = existing.rows[0]?.id ? String(existing.rows[0].id) : tag.id;

    await db.execute({
      sql: `
        INSERT INTO tags (id, language, slug, name)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          language = excluded.language,
          slug = excluded.slug,
          name = excluded.name
      `,
      args: [tagId, tag.language, tag.slug, tag.name],
    });
    tagIdByKey.set(entityKey(tag.language, tag.slug), tagId);
  }
  console.log(
    `[${label}] Справочники синхронизированы за ${formatDurationMs(performance.now() - dictsStart)}`
  );

  const articlesStart = performance.now();
  const totalArticles = articles.length;
  const stats: MigrationStats = { inserted: 0, updated: 0, skipped: 0, errors: 0 };
  console.log(
    `[${label}] Миграция статей: всего ${totalArticles}${options.skipExisting ? ' (режим --skip-existing включён)' : ''}`
  );

  for (let i = 0; i < totalArticles; i++) {
    const article = articles[i];
    const current = i + 1;

    try {
      const existingArticle = await db.execute({
        sql: 'SELECT id FROM articles WHERE language = ? AND slug = ? LIMIT 1',
        args: [article.language, article.slug],
      });
      const isExisting = existingArticle.rows.length > 0;

      if (isExisting && options.skipExisting) {
        stats.skipped += 1;
        if (shouldLogProgress(current, totalArticles)) {
          console.log(
            `${formatProgressPrefix(current, totalArticles)} [${label}] Пропущена статья (уже существует): ${article.language}/${article.slug}`
          );
        }
        continue;
      }

      // Known PK before the write batch (ON CONFLICT keeps existing id when row already exists).
      const articleId = isExisting ? String(existingArticle.rows[0].id) : article.id;
      const rubricId =
        rubricIdByKey.get(entityKey(article.rubric.language, article.rubric.slug)) ??
        article.rubric.id;
      const authorLinks = resolveAuthorLinks(article.authors, authorIdByKey);
      const tagIds = uniqueIds(
        article.tags.map(
          (tag) => tagIdByKey.get(entityKey(tag.language, tag.slug)) ?? tag.id
        )
      );

      // One D1/libsql batch: article + authors + tags (no BEGIN/COMMIT — D1 rejects them).
      await upsertArticleWithLinks(db, {
        articleId,
        article,
        rubricId,
        authorLinks,
        tagIds,
      });

      if (isExisting) {
        stats.updated += 1;
      } else {
        stats.inserted += 1;
      }

      if (shouldLogProgress(current, totalArticles)) {
        const actionLabel = isExisting ? 'обновлена' : 'создана';
        console.log(
          `${formatProgressPrefix(current, totalArticles)} [${label}] Статья ${actionLabel} (${isExisting ? 'slug найден' : 'новый slug'}): ${article.slug}`
        );
      }
    } catch (error) {
      stats.errors += 1;
      const detail = errorMessage(error);
      const hint = isSqliteConstraintError(error) ? ' (constraint)' : '';
      console.warn(
        `${formatProgressPrefix(current, totalArticles)} [${label}] Ошибка статьи ${article.language}/${article.slug}: ${detail}${hint} — продолжаем`
      );
    }
  }
  console.log(
    `[${label}] Обработка статей завершена за ${formatDurationMs(performance.now() - articlesStart)} (${formatStatsSummary(stats)})`
  );

  await rebuildArticlesFts(db, label);

  console.log(
    `${label}: рубрик — ${uniqueRubrics.size}, авторов — ${uniqueAuthors.size}, тегов — ${uniqueTags.size}, статей — ${articles.length} [${formatStatsSummary(stats)}] (этап: ${formatDurationMs(performance.now() - startTime)})`
  );

  return stats;
}

async function migrateToTurso(
  articles: ParsedArticle[],
  options: MigrationOptions
): Promise<MigrationStats> {
  const url = process.env.PRIVATE_TURSO_DATABASE_URL?.trim() || 'file:./local.db';
  const authToken = process.env.PRIVATE_TURSO_AUTH_TOKEN?.trim();
  const db = wrapLibsqlAsSqliteDb(createLibsqlClient({ url, authToken }));
  console.log(`[Turso/SQLite] Клиент: ${url}`);
  return migrateToSqliteBackend(articles, options, db, 'Turso/SQLite');
}

async function migrateToD1(
  articles: ParsedArticle[],
  options: MigrationOptions
): Promise<MigrationStats> {
  const db = createD1Client();
  const schemaPath = fsSync.existsSync(D1_SCHEMA_FILE) ? D1_SCHEMA_FILE : SQLITE_SCHEMA_FILE;
  await applySqliteSchemaFile(db, schemaPath, 'Cloudflare D1');
  return migrateToSqliteBackend(articles, options, db, 'Cloudflare D1');
}

/** Chunk size for PostgREST upserts/deletes (HTML payloads can be large). */
const SUPABASE_WRITE_CHUNK = 100;
const SUPABASE_ID_CHUNK = 200;
const SUPABASE_SELECT_PAGE = 1000;

function chunkArray<T>(items: T[], size: number): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function resolveSupabaseMigrateKey(): { key: string; source: string } {
  const serviceRole = process.env.PRIVATE_SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceRole) {
    return { key: serviceRole, source: 'PRIVATE_SUPABASE_SERVICE_ROLE_KEY' };
  }

  const fromKey = process.env.PRIVATE_SUPABASE_KEY?.trim();
  if (fromKey) {
    console.warn(
      '[Supabase] PRIVATE_SUPABASE_SERVICE_ROLE_KEY не задан — используется PRIVATE_SUPABASE_KEY. ' +
        'После включения RLS запись, скорее всего, будет отклонена; укажите service_role.'
    );
    return { key: fromKey, source: 'PRIVATE_SUPABASE_KEY' };
  }

  const fromAnon = process.env.PRIVATE_SUPABASE_ANON_KEY?.trim();
  if (fromAnon) {
    console.warn(
      '[Supabase] PRIVATE_SUPABASE_SERVICE_ROLE_KEY не задан — используется PRIVATE_SUPABASE_ANON_KEY. ' +
        'После включения RLS запись, скорее всего, будет отклонена; укажите service_role.'
    );
    return { key: fromAnon, source: 'PRIVATE_SUPABASE_ANON_KEY' };
  }

  throw new Error(
    'Для миграции в Supabase задайте PRIVATE_SUPABASE_SERVICE_ROLE_KEY (рекомендуется при RLS). ' +
      'PRIVATE_SUPABASE_KEY — только для чтения в приложении.'
  );
}

async function migrateToSupabase(
  articles: ParsedArticle[],
  options: MigrationOptions
): Promise<MigrationStats> {
  const startTime = performance.now();
  const supabaseUrl = process.env.PRIVATE_SUPABASE_URL?.trim();
  if (!supabaseUrl) {
    throw new Error('В env-файле не задан PRIVATE_SUPABASE_URL');
  }

  const { key: supabaseKey, source: keySource } = resolveSupabaseMigrateKey();
  const supabase = createSupabaseClient(supabaseUrl, supabaseKey);
  console.log(`[Supabase] Клиент: ${supabaseUrl} (ключ: ${keySource})`);

  const { uniqueRubrics, uniqueAuthors, uniqueTags } = collectUniqueEntities(articles);
  console.log(
    `[Supabase] Синхронизация справочников: рубрик — ${uniqueRubrics.size}, авторов — ${uniqueAuthors.size}, тегов — ${uniqueTags.size}`
  );

  const checkStart = performance.now();
  const articleKey = (language: string, slug: string) => `${language}:${slug}`;
  /** Existing DB ids by language:slug — reuse so FK links are not orphaned. */
  const existingIdByKey = new Map<string, string>();
  const existingRubricIdByKey = new Map<string, string>();
  const existingAuthorIdByKey = new Map<string, string>();
  const existingTagIdByKey = new Map<string, string>();

  for (const table of [
    { name: 'rubrics' as const, map: existingRubricIdByKey },
    { name: 'authors' as const, map: existingAuthorIdByKey },
    { name: 'tags' as const, map: existingTagIdByKey },
    { name: 'articles' as const, map: existingIdByKey },
  ]) {
    let from = 0;
    for (;;) {
      const to = from + SUPABASE_SELECT_PAGE - 1;
      const { data: rows, error } = await supabase
        .from(table.name)
        .select('id, language, slug')
        .range(from, to);
      if (error) throw error;
      const batch = rows || [];
      for (const row of batch) {
        if (!row?.slug) continue;
        table.map.set(entityKey(String(row.language || 'en'), String(row.slug)), String(row.id));
      }
      if (batch.length < SUPABASE_SELECT_PAGE) break;
      from += SUPABASE_SELECT_PAGE;
    }
  }

  const resolveRubricId = (e: ParsedEntity) =>
    existingRubricIdByKey.get(entityKey(e.language, e.slug)) || e.id;
  const resolveAuthorId = (e: ParsedAuthor) =>
    existingAuthorIdByKey.get(entityKey(e.language, e.slug)) || e.id;
  const resolveTagId = (e: ParsedEntity) =>
    existingTagIdByKey.get(entityKey(e.language, e.slug)) || e.id;

  const articlesToProcess = options.skipExisting
    ? articles.filter((a) => !existingIdByKey.has(articleKey(a.language, a.slug)))
    : articles;

  /** Resolved DB id per processed article (existing row id or deterministic). */
  const resolvedIds = articlesToProcess.map((article) => {
    const key = articleKey(article.language, article.slug);
    return existingIdByKey.get(key) || article.id;
  });

  const stats: MigrationStats = {
    inserted: articles.filter((a) => !existingIdByKey.has(articleKey(a.language, a.slug))).length,
    updated: options.skipExisting
      ? 0
      : articles.filter((a) => existingIdByKey.has(articleKey(a.language, a.slug))).length,
    skipped: options.skipExisting
      ? articles.filter((a) => existingIdByKey.has(articleKey(a.language, a.slug))).length
      : 0,
    errors: 0,
  };

  console.log(
    `[Supabase] Проверка language+slug завершена за ${formatDurationMs(performance.now() - checkStart)} (${formatStatsSummary(stats)})`
  );

  const dictsStart = performance.now();
  // Upsert dictionaries with stable DB ids (do not rewrite PK on conflict).
  for (const batch of chunkArray(
    Array.from(uniqueRubrics.values()).map((r) => ({
      id: resolveRubricId(r),
      language: r.language,
      slug: r.slug,
      name: r.name,
    })),
    SUPABASE_WRITE_CHUNK
  )) {
    const { error: rubricsError } = await supabase
      .from('rubrics')
      .upsert(batch, { onConflict: 'language,slug' });
    if (rubricsError) throw rubricsError;
  }

  for (const batch of chunkArray(
    Array.from(uniqueAuthors.values()).map((a) => ({
      id: resolveAuthorId(a),
      language: a.language,
      slug: a.slug,
      name: a.name,
      role: a.role,
      bio: a.bio,
      avatar: a.avatar,
    })),
    SUPABASE_WRITE_CHUNK
  )) {
    const { error: authorsError } = await supabase
      .from('authors')
      .upsert(batch, { onConflict: 'language,slug' });
    if (authorsError) throw authorsError;
  }

  if (uniqueTags.size > 0) {
    for (const batch of chunkArray(
      Array.from(uniqueTags.values()).map((t) => ({
        id: resolveTagId(t),
        language: t.language,
        slug: t.slug,
        name: t.name,
      })),
      SUPABASE_WRITE_CHUNK
    )) {
      const { error: tagsError } = await supabase
        .from('tags')
        .upsert(batch, { onConflict: 'language,slug' });
      if (tagsError) throw tagsError;
    }
  }
  console.log(
    `[Supabase] Справочники синхронизированы за ${formatDurationMs(performance.now() - dictsStart)}`
  );

  const articlesPayload = articlesToProcess.map((article, idx) => ({
    id: resolvedIds[idx],
    language: article.language,
    slug: article.slug,
    source: article.source,
    title: article.title,
    subtitle: article.subtitle,
    content_html: article.contentHtml,
    plain_text: article.plainText,
    published_at: article.publishedAt,
    updated_at: article.updatedAt,
    year: publicationYearFromIso(article.publishedAt),
    rubric_id: resolveRubricId(article.rubric),
    genre: article.genre,
    cover_image: article.coverImage,
    cover_caption: article.coverCaption,
    featured: article.featured,
  }));

  const articlesStart = performance.now();
  if (articlesPayload.length > 0) {
    const batches = chunkArray(articlesPayload, SUPABASE_WRITE_CHUNK);
    console.log(
      `[Supabase] Запись статей (${articlesPayload.length}, батчей — ${batches.length})...`
    );
    for (let i = 0; i < batches.length; i++) {
      const { error: articlesError } = await supabase
        .from('articles')
        .upsert(batches[i], { onConflict: 'language,slug' });
      if (articlesError) throw articlesError;
      if (shouldLogProgress(i + 1, batches.length)) {
        console.log(
          `${formatProgressPrefix(i + 1, batches.length)} [Supabase] Батч статей записан`
        );
      }
    }
  } else {
    console.log('[Supabase] Новых или обновляемых статей нет — запись пропущена');
  }
  console.log(
    `[Supabase] Этап записи статей завершён за ${formatDurationMs(performance.now() - articlesStart)}`
  );

  const linksStart = performance.now();
  // Replace join rows for processed articles only (same pattern as Turso/Postgres).
  if (resolvedIds.length > 0) {
    console.log('[Supabase] Обновление связей авторов и тегов...');
    for (const idBatch of chunkArray(resolvedIds, SUPABASE_ID_CHUNK)) {
      const { error: delAuthorsErr } = await supabase
        .from('article_authors')
        .delete()
        .in('article_id', idBatch);
      if (delAuthorsErr) throw delAuthorsErr;

      const { error: delTagsErr } = await supabase
        .from('article_tags')
        .delete()
        .in('article_id', idBatch);
      if (delTagsErr) throw delTagsErr;
    }
  }

  const authorLinks = articlesToProcess.flatMap((article, idx) =>
    article.authors.map((author, position) => ({
      article_id: resolvedIds[idx],
      author_id: resolveAuthorId(author),
      position,
    }))
  );

  for (const batch of chunkArray(authorLinks, SUPABASE_WRITE_CHUNK)) {
    const { error: linkAuthorsErr } = await supabase.from('article_authors').insert(batch);
    if (linkAuthorsErr) throw linkAuthorsErr;
  }

  const tagLinks = articlesToProcess.flatMap((article, idx) =>
    article.tags.map((tag) => ({
      article_id: resolvedIds[idx],
      tag_id: resolveTagId(tag),
    }))
  );

  for (const batch of chunkArray(tagLinks, SUPABASE_WRITE_CHUNK)) {
    const { error: linkTagsErr } = await supabase.from('article_tags').insert(batch);
    if (linkTagsErr) throw linkTagsErr;
  }
  console.log(`[Supabase] Связи обновлены за ${formatDurationMs(performance.now() - linksStart)}`);

  console.log(
    `Supabase (${supabaseUrl}): рубрик — ${uniqueRubrics.size}, авторов — ${uniqueAuthors.size}, тегов — ${uniqueTags.size}, статей — ${articles.length} [${formatStatsSummary(stats)}] (этап: ${formatDurationMs(performance.now() - startTime)})`
  );

  return stats;
}

async function migrateToPostgres(
  articles: ParsedArticle[],
  options: MigrationOptions
): Promise<MigrationStats> {
  const startTime = performance.now();
  const connectionString = process.env.PRIVATE_POSTGRES_URL?.trim();
  if (!connectionString) {
    throw new Error('В env-файле не задан PRIVATE_POSTGRES_URL для миграции в PostgreSQL');
  }

  const useSsl =
    process.env.PRIVATE_POSTGRES_SSLMODE === 'require' ||
    process.env.PRIVATE_POSTGRES_SSL === 'true' ||
    connectionString.includes('sslmode=require');

  const pool = new Pool({
    connectionString,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  });

  const { uniqueRubrics, uniqueAuthors, uniqueTags } = collectUniqueEntities(articles);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const schemaStart = performance.now();
    console.log('[PostgreSQL] Применение схемы БД...');
    await ensurePostgresSchema(client);
    console.log(
      `[PostgreSQL] Схема применена за ${formatDurationMs(performance.now() - schemaStart)}`
    );

    const dictsStart = performance.now();
    console.log(
      `[PostgreSQL] Синхронизация справочников: рубрик — ${uniqueRubrics.size}, авторов — ${uniqueAuthors.size}, тегов — ${uniqueTags.size}`
    );

    const rubricIdByKey = new Map<string, string>();
    const authorIdByKey = new Map<string, string>();
    const tagIdByKey = new Map<string, string>();

    for (const rubric of uniqueRubrics.values()) {
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM rubrics WHERE language = $1 AND slug = $2 LIMIT 1',
        [rubric.language, rubric.slug]
      );
      const rubricId = existing.rows[0]?.id || rubric.id;

      await client.query(
        `
          INSERT INTO rubrics (id, language, slug, name)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (id) DO UPDATE SET
            language = EXCLUDED.language,
            slug = EXCLUDED.slug,
            name = EXCLUDED.name
        `,
        [rubricId, rubric.language, rubric.slug, rubric.name]
      );
      rubricIdByKey.set(entityKey(rubric.language, rubric.slug), rubricId);
    }

    for (const author of uniqueAuthors.values()) {
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM authors WHERE language = $1 AND slug = $2 LIMIT 1',
        [author.language, author.slug]
      );
      const authorId = existing.rows[0]?.id || author.id;

      await client.query(
        `
          INSERT INTO authors (id, language, slug, name, role, bio, avatar)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          ON CONFLICT (id) DO UPDATE SET
            language = EXCLUDED.language,
            slug = EXCLUDED.slug,
            name = EXCLUDED.name,
            role = CASE WHEN EXCLUDED.role != '' THEN EXCLUDED.role ELSE authors.role END,
            bio = CASE WHEN EXCLUDED.bio != '' THEN EXCLUDED.bio ELSE authors.bio END,
            avatar = COALESCE(EXCLUDED.avatar, authors.avatar)
        `,
        [
          authorId,
          author.language,
          author.slug,
          author.name,
          author.role,
          author.bio,
          author.avatar,
        ]
      );
      authorIdByKey.set(entityKey(author.language, author.slug), authorId);
    }

    for (const tag of uniqueTags.values()) {
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM tags WHERE language = $1 AND slug = $2 LIMIT 1',
        [tag.language, tag.slug]
      );
      const tagId = existing.rows[0]?.id || tag.id;

      await client.query(
        `
          INSERT INTO tags (id, language, slug, name)
          VALUES ($1, $2, $3, $4)
          ON CONFLICT (id) DO UPDATE SET
            language = EXCLUDED.language,
            slug = EXCLUDED.slug,
            name = EXCLUDED.name
        `,
        [tagId, tag.language, tag.slug, tag.name]
      );
      tagIdByKey.set(entityKey(tag.language, tag.slug), tagId);
    }
    console.log(
      `[PostgreSQL] Справочники синхронизированы за ${formatDurationMs(performance.now() - dictsStart)}`
    );

    const articlesStart = performance.now();
    const totalArticles = articles.length;
    const stats: MigrationStats = { inserted: 0, updated: 0, skipped: 0, errors: 0 };
    console.log(
      `[PostgreSQL] Миграция статей: всего ${totalArticles}${options.skipExisting ? ' (режим --skip-existing включён)' : ''}`
    );

    for (let i = 0; i < totalArticles; i++) {
      const article = articles[i];
      const current = i + 1;

      await client.query('SAVEPOINT article_row');
      try {
        const existingArticle = await client.query<{ id: string }>(
          'SELECT id FROM articles WHERE language = $1 AND slug = $2 LIMIT 1',
          [article.language, article.slug]
        );
        const isExisting = existingArticle.rows.length > 0;

        if (isExisting && options.skipExisting) {
          await client.query('RELEASE SAVEPOINT article_row');
          stats.skipped += 1;
          if (shouldLogProgress(current, totalArticles)) {
            console.log(
              `${formatProgressPrefix(current, totalArticles)} [PostgreSQL] Пропущена статья (уже существует): ${article.language}/${article.slug}`
            );
          }
          continue;
        }

        const articleId = isExisting ? existingArticle.rows[0].id : article.id;
        const rubricId =
          rubricIdByKey.get(entityKey(article.rubric.language, article.rubric.slug)) ??
          article.rubric.id;
        const authorLinks = resolveAuthorLinks(article.authors, authorIdByKey);
        const tagIds = uniqueIds(
          article.tags.map(
            (tag) => tagIdByKey.get(entityKey(tag.language, tag.slug)) ?? tag.id
          )
        );

        await client.query(
          `
            INSERT INTO articles (
              id, language, slug, source, title, subtitle, content_html, plain_text,
              published_at, updated_at, year, rubric_id, genre,
              cover_image, cover_caption, featured
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
            ON CONFLICT (language, slug) DO UPDATE SET
              source = EXCLUDED.source,
              title = EXCLUDED.title,
              subtitle = EXCLUDED.subtitle,
              content_html = EXCLUDED.content_html,
              plain_text = EXCLUDED.plain_text,
              published_at = EXCLUDED.published_at,
              updated_at = EXCLUDED.updated_at,
              year = EXCLUDED.year,
              rubric_id = EXCLUDED.rubric_id,
              genre = EXCLUDED.genre,
              cover_image = EXCLUDED.cover_image,
              cover_caption = EXCLUDED.cover_caption,
              featured = EXCLUDED.featured
          `,
          [
            articleId,
            article.language,
            article.slug,
            article.source,
            article.title,
            article.subtitle,
            article.contentHtml,
            article.plainText,
            article.publishedAt,
            article.updatedAt,
            publicationYearFromIso(article.publishedAt),
            rubricId,
            article.genre,
            article.coverImage,
            article.coverCaption,
            article.featured,
          ]
        );

        await client.query('DELETE FROM article_authors WHERE article_id = $1', [articleId]);
        for (const link of authorLinks) {
          await client.query(
            `
              INSERT INTO article_authors (article_id, author_id, position)
              VALUES ($1, $2, $3)
              ON CONFLICT (article_id, author_id) DO NOTHING
            `,
            [articleId, link.id, link.position]
          );
        }

        await client.query('DELETE FROM article_tags WHERE article_id = $1', [articleId]);
        for (const tagId of tagIds) {
          await client.query(
            `
              INSERT INTO article_tags (article_id, tag_id)
              VALUES ($1, $2)
              ON CONFLICT (article_id, tag_id) DO NOTHING
            `,
            [articleId, tagId]
          );
        }

        await client.query('RELEASE SAVEPOINT article_row');

        if (isExisting) {
          stats.updated += 1;
        } else {
          stats.inserted += 1;
        }

        if (shouldLogProgress(current, totalArticles)) {
          const statusText = isExisting ? 'обновлена (slug найден)' : 'создана (новый slug)';
          console.log(
            `${formatProgressPrefix(current, totalArticles)} [PostgreSQL] Статья ${statusText}: ${article.slug}`
          );
        }
      } catch (error) {
        try {
          await client.query('ROLLBACK TO SAVEPOINT article_row');
        } catch {
          // Transaction may already be unusable; outer catch will ROLLBACK.
        }
        stats.errors += 1;
        console.warn(
          `${formatProgressPrefix(current, totalArticles)} [PostgreSQL] Ошибка статьи ${article.language}/${article.slug}: ${errorMessage(error)} — продолжаем`
        );
      }
    }
    console.log(
      `[PostgreSQL] Обработка статей завершена за ${formatDurationMs(performance.now() - articlesStart)} (${formatStatsSummary(stats)})`
    );

    const commitStart = performance.now();
    await client.query('COMMIT');
    console.log(
      `[PostgreSQL] Транзакция зафиксирована за ${formatDurationMs(performance.now() - commitStart)}`
    );

    console.log(
      `PostgreSQL: рубрик — ${uniqueRubrics.size}, авторов — ${uniqueAuthors.size}, тегов — ${uniqueTags.size}, статей — ${articles.length} [${formatStatsSummary(stats)}] (этап: ${formatDurationMs(performance.now() - startTime)})`
    );

    return stats;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const totalStart = performance.now();
  const target = (process.env.PUBLIC_DATA_SOURCE || 'd1').toLowerCase();
  const options: MigrationOptions = {
    skipExisting: shouldSkipExistingArticles(),
  };

  const articles = await readMarkdownArticles();

  const targetStart = performance.now();
  let stats: MigrationStats;

  if (target === 'postgres' || target === 'postgresql' || target === 'pg') {
    stats = await migrateToPostgres(articles, options);
  } else if (target === 'supabase') {
    stats = await migrateToSupabase(articles, options);
  } else if (target === 'turso' || target === 'sqlite') {
    stats = await migrateToTurso(articles, options);
  } else if (target === 'd1' || target === 'cloudflare-d1' || target === 'cloudflare_d1') {
    stats = await migrateToD1(articles, options);
  } else {
    throw new Error(`Неподдерживаемый PUBLIC_DATA_SOURCE для миграции: ${target}`);
  }

  console.log(
    `Миграция (${target}) завершена за ${formatDurationMs(performance.now() - targetStart)} [${formatStatsSummary(stats)}]. Общее время: ${formatDurationMs(performance.now() - totalStart)}`
  );

  if (stats.errors > 0) {
    console.warn(
      `Миграция завершена с ошибками по ${stats.errors} статей(е) — см. предупреждения выше.`
    );
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Ошибка миграции:', err);
  process.exit(1);
});
