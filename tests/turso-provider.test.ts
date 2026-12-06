import 'dotenv/config';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import {
  splitAuthorsWithRoles,
  normalizeAssetHref,
  MarkdownProvider,
} from '../src/lib/db/markdown';
import { TursoProvider } from '../src/lib/db/turso';

describe('splitAuthorsWithRoles', () => {
  it('парсит роли со скобками и запятыми внутри роли', () => {
    const input =
      'Иван Иванов (обозреватель, отдел политики), Анна Петрова, Пётр Сидоров (редактор, спецпроект)';
    const res = splitAuthorsWithRoles(input);

    assert.deepEqual(res, [
      { name: 'Иван Иванов', role: 'обозреватель, отдел политики' },
      { name: 'Анна Петрова', role: undefined },
      { name: 'Пётр Сидоров', role: 'редактор, спецпроект' },
    ]);
  });

  it('корректно обрабатывает пустые значения и дедуплицирует по имени', () => {
    assert.deepEqual(splitAuthorsWithRoles(''), []);
    assert.deepEqual(splitAuthorsWithRoles(null), []);
    assert.deepEqual(splitAuthorsWithRoles('Иван Иванов (роль 1), иван иванов (роль 2)'), [
      { name: 'Иван Иванов', role: 'роль 1' },
    ]);
  });
});

describe('normalizeAssetHref', () => {
  const prevBaseUrl = process.env.PUBLIC_MEDIA_BASE_URL;

  afterEach(() => {
    if (prevBaseUrl === undefined) {
      delete process.env.PUBLIC_MEDIA_BASE_URL;
    } else {
      process.env.PUBLIC_MEDIA_BASE_URL = prevBaseUrl;
    }
  });

  it('формирует путь вида _assets/... без пути статьи при наличии PUBLIC_MEDIA_BASE_URL', () => {
    process.env.PUBLIC_MEDIA_BASE_URL = 'https://cdn.example.org/';
    assert.equal(
      normalizeAssetHref('_assets/e1/e1744a527a94287346a16371ff168e3e.webp'),
      'https://cdn.example.org/_assets/e1/e1744a527a94287346a16371ff168e3e.webp'
    );
    assert.equal(
      normalizeAssetHref('./_assets/e1/e1744a527a94287346a16371ff168e3e.webp'),
      'https://cdn.example.org/_assets/e1/e1744a527a94287346a16371ff168e3e.webp'
    );
  });

  it('возвращает корневой путь /_assets/... если PUBLIC_MEDIA_BASE_URL не задан или пуст (public/)', () => {
    delete process.env.PUBLIC_MEDIA_BASE_URL;
    assert.equal(normalizeAssetHref('_assets/e1/img.webp'), '/_assets/e1/img.webp');
    process.env.PUBLIC_MEDIA_BASE_URL = '';
    assert.equal(normalizeAssetHref('_assets/e1/img.webp'), '/_assets/e1/img.webp');
    process.env.PUBLIC_MEDIA_BASE_URL = '   ';
    assert.equal(normalizeAssetHref('_assets/e1/img.webp'), '/_assets/e1/img.webp');
  });

  it('не переписывает внешние URL', () => {
    assert.equal(
      normalizeAssetHref('https://images.example.org/photo.jpg'),
      'https://images.example.org/photo.jpg'
    );
  });
});

describe('MarkdownProvider — пагинация и поиск', () => {
  let tempDir: string;
  let articlesDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'monograf-md-test-'));
    articlesDir = path.join(tempDir, 'src/content/articles');
    await fs.mkdir(path.join(articlesDir, '2026/11'), { recursive: true });

    const articles = [
      {
        relPath: '2026/11/a1.md',
        content: `---
title: Первая статья про транспорт
subtitle: Подзаголовок один
date: 2026-11-10T10:00:00Z
authors: Иван Иванов (обозреватель, отдел политики), Анна Петрова
rubric: Город
genre: Репортаж
tags: транспорт, политика
---
Текст первой статьи с изображением ![](_assets/e1/e1744a527a94287346a16371ff168e3e.webp).
`,
      },
      {
        relPath: '2026/11/a2.md',
        content: `---
title: Вторая статья про культуру
subtitle: Подзаголовок два
date: 2026-11-20T10:00:00Z
authors: Пётр Сидоров (редактор, культура)
rubric: Культура
genre: Интервью
tags: книги, политика
---
Текст второй статьи.
`,
      },
      {
        relPath: '2026/11/a3.md',
        content: `---
title: Третья статья про архив
subtitle: Подзаголовок три
date: 2026-11-15T10:00:00Z
authors: Анна Петрова
rubric: Технологии
genre: Разбор
tags: транспорт, архив
---
Текст третьей статьи.
`,
      },
      {
        relPath: '2026/11/a-draft.md',
        content: `---
title: Черновик не для сайта
date: 2026-11-25T10:00:00Z
authors: Анна Петрова
rubric: Город
draft: true
---
Секретный черновик.
`,
      },
    ];

    for (const item of articles) {
      await fs.writeFile(path.join(articlesDir, item.relPath), item.content, 'utf-8');
    }
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('корректно пагинирует статьи с несколькими авторами и тегами', async () => {
    const provider = new MarkdownProvider(articlesDir);
    const page1 = await provider.getLatestArticles(1, 2);
    assert.equal(page1.total, 3);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.page, 1);
    assert.equal(page1.items.length, 2);
    assert.equal(page1.items[0].slug, '2026/11/a2');
    assert.equal(page1.items[1].slug, '2026/11/a3');

    const page2 = await provider.getLatestArticles(2, 2);
    assert.equal(page2.items.length, 1);
    assert.equal(page2.items[0].slug, '2026/11/a1');
    assert.equal(page2.items[0].authors[0].role, 'обозреватель, отдел политики');
  });

  it('ищет по автору, тегу и содержимому', async () => {
    const provider = new MarkdownProvider(articlesDir);
    const byAuthor = await provider.searchArticles('Сидоров');
    assert.equal(byAuthor.length, 1);
    assert.equal(byAuthor[0].slug, '2026/11/a2');

    const byTag = await provider.searchArticles('транспорт');
    assert.equal(byTag.length, 2);
  });

  it('не показывает статьи с draft: true', async () => {
    const provider = new MarkdownProvider(articlesDir);
    const latest = await provider.getLatestArticles(1, 20);
    assert.equal(latest.total, 3);
    assert.equal(await provider.getArticleBySlug('2026/11/a-draft'), null);
    assert.equal((await provider.searchArticles('Черновик')).length, 0);
  });
});

describe('TursoProvider — пагинация по тегам и поиск', () => {
  it('не дублирует статьи и корректно сортирует по дате при нескольких авторах и тегах', async () => {
    const db = createClient({ url: ':memory:' });

    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));

      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO authors VALUES
        ('au1', 'en', 'ivan-ivanov', 'Иван Иванов', 'обозреватель, политика', '', NULL),
        ('au2', 'en', 'anna-petrova', 'Анна Петрова', '', '', NULL);
      INSERT INTO tags VALUES ('t1', 'en', 'novosti', 'Новости'), ('t2', 'en', 'analitika', 'Аналитика');

      INSERT INTO articles VALUES
        ('art1', 'en', 's1', '', 'Заголовок старый', '', '<p>1</p>', '1', '2026-10-01T00:00:00.000Z', NULL, 2026, 'r1', 'Заметка', NULL, NULL, 0, 0),
        ('art2', 'en', 's2', '', 'Заголовок новый', '', '<p>2</p>', '2', '2026-11-01T00:00:00.000Z', NULL, 2026, 'r1', 'Заметка', NULL, NULL, 0, 0);

      INSERT INTO article_authors VALUES ('art1', 'au1', 0), ('art1', 'au2', 1), ('art2', 'au2', 0);
      INSERT INTO article_tags VALUES ('art1', 't1'), ('art1', 't2'), ('art2', 't1');
    `);

    const provider = new TursoProvider(db);
    const byTag = await provider.getArticlesByTag('novosti', 1, 10);

    assert.ok(byTag);
    assert.equal(byTag.result.total, 2);
    assert.equal(byTag.result.items.length, 2);
    assert.equal(byTag.result.items[0].slug, 's2');
    assert.equal(byTag.result.items[1].slug, 's1');
    assert.equal(byTag.result.items[1].authors[0].role, 'обозреватель, политика');

    const searchByAuthor = await provider.searchArticles('Иван');
    assert.equal(searchByAuthor.length, 1);
    assert.equal(searchByAuthor[0].slug, 's1');
    assert.equal(searchByAuthor[0].contentHtml, '');
  });

  it('uses articles_fts when present (no LIKE scan path for body tokens)', async () => {
    const db = createClient({ url: ':memory:' });

    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));
      CREATE VIRTUAL TABLE articles_fts USING fts5(
        article_id UNINDEXED, language UNINDEXED, title, subtitle, genre, plain_text,
        tokenize = 'unicode61 remove_diacritics 2'
      );

      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO authors VALUES ('au1', 'en', 'ivan', 'Иван', '', '', NULL);
      INSERT INTO articles VALUES
        ('art1', 'en', 's1', '', 'Заголовок', '', '<p>body</p>', 'уникальный токен метрополитен внутри текста', '2026-10-01T00:00:00.000Z', NULL, 2026, 'r1', '', NULL, NULL, 0, 0),
        ('art2', 'en', 's2', '', 'Другое', '', '<p>x</p>', 'без совпадения', '2026-11-01T00:00:00.000Z', NULL, 2026, 'r1', '', NULL, NULL, 0, 0);
      INSERT INTO article_authors VALUES ('art1', 'au1', 0);
      INSERT INTO articles_fts(article_id, language, title, subtitle, genre, plain_text)
        SELECT id, language, title, subtitle, genre, plain_text FROM articles;
    `);

    const sqlLog: string[] = [];
    const loggingDb = {
      execute: async (stmt: { sql?: string; args?: unknown[] } | string) => {
        const sql = typeof stmt === 'string' ? stmt : String(stmt.sql || '');
        sqlLog.push(sql);
        return db.execute(stmt as never);
      },
    };

    const provider = new TursoProvider(loggingDb as never);
    const found = await provider.searchArticlesPaginated('метрополитен', 1, 10);
    assert.equal(found.total, 1);
    assert.equal(found.items[0].slug, 's1');
    assert.ok(
      sqlLog.some((sql) => /articles_fts\s+MATCH/i.test(sql)),
      'expected FTS MATCH query'
    );
    assert.ok(
      !sqlLog.some((sql) => /plain_text\s+LIKE/i.test(sql)),
      'FTS path should not LIKE plain_text'
    );

    const withBody = await provider.searchArticles('метрополитен', undefined, {
      includeBody: true,
    });
    assert.match(withBody[0].contentHtml, /body/);
  });

  it('does not return empty items with a positive total after out-of-range page retry', async () => {
    const db = createClient({ url: ':memory:' });
    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));
      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO articles VALUES
        ('art1', 'en', 's1', '', 'Match me', '', '', 'needle', '2026-10-01T00:00:00.000Z', NULL, 2026, 'r1', '', NULL, NULL, 0, 0);
    `);

    let pageFetches = 0;
    const flakyDb = {
      execute: async (stmt: { sql?: string; args?: unknown[] } | string) => {
        const sql = typeof stmt === 'string' ? stmt : String(stmt.sql || '');
        const result = await db.execute(stmt as never);
        // Simulate COUNT saying matches exist while every paged SELECT returns nothing.
        if (/COUNT\(\*\)\s+AS\s+total\b/i.test(sql) && !/OVER\s*\(/i.test(sql)) {
          return { rows: [{ total: 3 }] };
        }
        if (/COUNT\(\*\)\s+OVER\s*\(/i.test(sql)) {
          pageFetches += 1;
          return { rows: [] };
        }
        return result;
      },
    };

    const provider = new TursoProvider(flakyDb as never);
    const page = await provider.searchArticlesPaginated('needle', 9, 10);
    assert.ok(pageFetches >= 2, 'expected clamped/fallback page fetches');
    assert.equal(page.items.length, 0);
    assert.equal(page.total, 0);
    assert.equal(page.page, 1);
    assert.equal(page.totalPages, 1);
  });

  it('hydrates large result sets without exceeding SQLite/D1 bind limits', async () => {
    const db = createClient({ url: ':memory:' });

    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));
      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO authors VALUES ('au1', 'en', 'ivan', 'Ivan', '', '', NULL);
      INSERT INTO tags VALUES ('t1', 'en', 'news', 'News');
    `);

    const insertArticles: string[] = [];
    const insertAuthors: string[] = [];
    const insertTags: string[] = [];
    for (let i = 0; i < 120; i++) {
      const id = `art${i}`;
      insertArticles.push(
        `('${id}', 'en', 's${i}', '', 'Title Europe ${i}', '', '<p>x</p>', 'Europe text', '2026-01-01T00:00:00.000Z', NULL, 2026, 'r1', '', NULL, NULL, 0, 0)`
      );
      insertAuthors.push(`('${id}', 'au1', 0)`);
      insertTags.push(`('${id}', 't1')`);
    }
    await db.execute(`INSERT INTO articles VALUES ${insertArticles.join(',')}`);
    await db.execute(`INSERT INTO article_authors VALUES ${insertAuthors.join(',')}`);
    await db.execute(`INSERT INTO article_tags VALUES ${insertTags.join(',')}`);

    const maxBindCalls: number[] = [];
    const countingDb = {
      execute: async (stmt: { sql?: string; args?: unknown[] } | string) => {
        if (typeof stmt !== 'string' && Array.isArray(stmt.args)) {
          maxBindCalls.push(stmt.args.length);
        }
        return db.execute(stmt as never);
      },
    };

    const provider = new TursoProvider(countingDb as never);
    const found = await provider.searchArticles('Europe');
    assert.equal(found.length, 120);
    assert.ok(
      maxBindCalls.every((n) => n <= 80),
      `bind sizes: ${maxBindCalls.join(',')}`
    );
    assert.equal(found[0].authors[0].name, 'Ivan');
    assert.equal(found[0].tags[0].name, 'News');
  });

  it('lists archive years and articles via denormalized year column', async () => {
    const db = createClient({ url: ':memory:' });

    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));
      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO articles VALUES
        ('art1', 'en', 's1', '', 'Old', '', '', '', '2024-06-01T00:00:00.000Z', NULL, 2024, 'r1', '', NULL, NULL, 0, 0),
        ('art2', 'en', 's2', '', 'Mid', '', '', '', '2025-03-01T00:00:00.000Z', NULL, 2025, 'r1', '', NULL, NULL, 0, 0),
        ('art3', 'en', 's3', '', 'New A', '', '', '', '2025-11-01T00:00:00.000Z', NULL, 2025, 'r1', '', NULL, NULL, 0, 0);
    `);

    const provider = new TursoProvider(db);
    assert.deepEqual(await provider.getArchiveYears(), [
      { year: 2025, count: 2 },
      { year: 2024, count: 1 },
    ]);

    const by2025 = await provider.getArticlesByYear(2025, 1, 10);
    assert.equal(by2025.total, 2);
    assert.deepEqual(
      by2025.items.map((a) => a.slug),
      ['s3', 's2']
    );
  });

  it('hides draft articles from lists, slug lookup, search, and counts', async () => {
    const db = createClient({ url: ':memory:' });

    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));
      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO authors VALUES ('au1', 'en', 'ivan', 'Иван', '', '', NULL);
      INSERT INTO tags VALUES ('t1', 'en', 'novosti', 'Новости');
      INSERT INTO articles VALUES
        ('art1', 'en', 'published', '', 'Published', '', '', 'visible body', '2026-10-01T00:00:00.000Z', NULL, 2026, 'r1', '', NULL, NULL, 0, 0),
        ('art2', 'en', 'draft-slug', '', 'Draft secret', '', '', 'draft body secret', '2026-11-01T00:00:00.000Z', NULL, 2026, 'r1', '', NULL, NULL, 0, 1);
      INSERT INTO article_authors VALUES ('art1', 'au1', 0), ('art2', 'au1', 0);
      INSERT INTO article_tags VALUES ('art1', 't1'), ('art2', 't1');
    `);

    const provider = new TursoProvider(db);
    const latest = await provider.getLatestArticles(1, 10);
    assert.equal(latest.total, 1);
    assert.equal(latest.items[0].slug, 'published');
    assert.equal(await provider.getArticleBySlug('draft-slug'), null);
    assert.equal((await provider.searchArticles('secret')).length, 0);
    assert.equal((await provider.getArticlesByTag('novosti', 1, 10))?.result.total, 1);
    const authors = await provider.getAuthorsPaginated(1, 10);
    assert.equal(authors.items[0].articleCount, 1);
  });

  it('falls back to published_at when articles.year is still 0', async () => {
    const db = createClient({ url: ':memory:' });

    await db.executeMultiple(`
      CREATE TABLE rubrics (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE authors (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar TEXT, UNIQUE (language, slug));
      CREATE TABLE tags (id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (language, slug));
      CREATE TABLE articles (
        id TEXT PRIMARY KEY, language TEXT NOT NULL DEFAULT 'en', slug TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', content_html TEXT NOT NULL DEFAULT '',
        plain_text TEXT NOT NULL DEFAULT '', published_at TEXT NOT NULL, updated_at TEXT,
        year INTEGER NOT NULL DEFAULT 0,
        rubric_id TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '', cover_image TEXT,
        cover_caption TEXT, featured INTEGER NOT NULL DEFAULT 0,
        draft INTEGER NOT NULL DEFAULT 0,
        UNIQUE (language, slug)
      );
      CREATE TABLE article_authors (article_id TEXT NOT NULL, author_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (article_id, author_id));
      CREATE TABLE article_tags (article_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (article_id, tag_id));
      INSERT INTO rubrics VALUES ('r1', 'en', 'gorod', 'Город');
      INSERT INTO articles VALUES
        ('art1', 'en', 's1', '', 'A', '', '', '', '2023-06-01T00:00:00.000Z', NULL, 0, 'r1', '', NULL, NULL, 0, 0),
        ('art2', 'en', 's2', '', 'B', '', '', '', '2024-03-01T00:00:00.000Z', NULL, 0, 'r1', '', NULL, NULL, 0, 0);
    `);

    const provider = new TursoProvider(db);
    assert.deepEqual(await provider.getArchiveYears(), [
      { year: 2024, count: 1 },
      { year: 2023, count: 1 },
    ]);
    assert.equal((await provider.getArticlesByYear(2023, 1, 10)).items[0].slug, 's1');
  });
});
