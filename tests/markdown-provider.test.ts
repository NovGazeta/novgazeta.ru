import 'dotenv/config';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, beforeEach, afterEach } from 'node:test';
import { localeCodes, locales } from '../src/config.ts';
import {
  MarkdownProvider,
  buildSlugFromFilePath,
  getConfiguredMarkdownRoots,
  getMarkdownArticlesDir,
  languageFromMarkdownArticlesDir,
  normalizeAssetHref,
  resolveMarkdownArticlesDir,
  splitAuthorsWithRoles,
} from '../src/lib/db/markdown';
import { toSlug } from '../src/lib/translit';

describe('MarkdownProvider — хелперы парсинга', () => {
  const prevR2Base = process.env.PUBLIC_MEDIA_BASE_URL;

  afterEach(() => {
    if (prevR2Base === undefined) {
      delete process.env.PUBLIC_MEDIA_BASE_URL;
    } else {
      process.env.PUBLIC_MEDIA_BASE_URL = prevR2Base;
    }
  });

  it('разбирает авторов с ролями, содержащими запятые', () => {
    const parsed = splitAuthorsWithRoles(
      'Иван Иванов (обозреватель, отдел политики), Анна Петрова, Пётр Сидоров (редактор, спецпроект)'
    );

    assert.deepEqual(parsed, [
      { name: 'Иван Иванов', role: 'обозреватель, отдел политики' },
      { name: 'Анна Петрова', role: undefined },
      { name: 'Пётр Сидоров', role: 'редактор, спецпроект' },
    ]);
  });

  it('нормализует пути _assets/... без включения пути MD-файла', () => {
    process.env.PUBLIC_MEDIA_BASE_URL = 'https://cdn.example.org/';

    assert.equal(
      normalizeAssetHref('_assets/e1/e1744a527a94287346a16371ff168e3e.webp'),
      'https://cdn.example.org/_assets/e1/e1744a527a94287346a16371ff168e3e.webp'
    );
    assert.equal(
      normalizeAssetHref('./_assets/a1/cover.webp'),
      'https://cdn.example.org/_assets/a1/cover.webp'
    );

    delete process.env.PUBLIC_MEDIA_BASE_URL;
    assert.equal(
      normalizeAssetHref('_assets/e1/e1744a527a94287346a16371ff168e3e.webp'),
      '/_assets/e1/e1744a527a94287346a16371ff168e3e.webp'
    );
    process.env.PUBLIC_MEDIA_BASE_URL = '';
    assert.equal(
      normalizeAssetHref('_assets/e1/e1744a527a94287346a16371ff168e3e.webp'),
      '/_assets/e1/e1744a527a94287346a16371ff168e3e.webp'
    );
  });

  it('формирует латинский slug через toSlug и slug статьи относительно каталога статей', () => {
    assert.equal(toSlug('Фёдор Тютчев'), 'fjodor-tjutchev');
    const articlesDir = path.resolve(process.cwd(), 'src/content/en/articles');
    const sampleFile = path.join(articlesDir, '2026/11/test-article.md');
    assert.equal(buildSlugFromFilePath(sampleFile, articlesDir), '2026/11/test-article');
  });
});

describe('getMarkdownArticlesDir', () => {
  const prevMarkdownDir = process.env.PRIVATE_MARKDOWN_ARTICLES_DIR;

  afterEach(() => {
    if (prevMarkdownDir === undefined) {
      delete process.env.PRIVATE_MARKDOWN_ARTICLES_DIR;
    } else {
      process.env.PRIVATE_MARKDOWN_ARTICLES_DIR = prevMarkdownDir;
    }
  });

  it('резолвит каталог из config для каждой локали относительно cwd', () => {
    delete process.env.PRIVATE_MARKDOWN_ARTICLES_DIR;
    for (const code of localeCodes) {
      const expected = path.resolve(process.cwd(), locales[code].markdownArticlesDir);
      assert.equal(getMarkdownArticlesDir(code), expected);
    }
  });

  it('без аргумента использует первую локаль из localeCodes', () => {
    delete process.env.PRIVATE_MARKDOWN_ARTICLES_DIR;
    assert.equal(getMarkdownArticlesDir(), getMarkdownArticlesDir(localeCodes[0]));
  });

  it('PRIVATE_MARKDOWN_ARTICLES_DIR перекрывает per-locale config', () => {
    process.env.PRIVATE_MARKDOWN_ARTICLES_DIR = './src/content/articles';
    const expected = path.resolve(process.cwd(), './src/content/articles');
    assert.equal(getMarkdownArticlesDir(), expected);
    assert.equal(getMarkdownArticlesDir(localeCodes[0]), expected);
    const roots = getConfiguredMarkdownRoots();
    assert.equal(roots.length, 1);
    assert.equal(roots[0].dir, expected);
  });

  it('resolveMarkdownArticlesDir оставляет абсолютный путь и нормализует относительный', () => {
    const absolute = path.resolve('/tmp', 'articles');
    assert.equal(resolveMarkdownArticlesDir(absolute), path.normalize(absolute));
    assert.equal(
      resolveMarkdownArticlesDir('./.data/content/en/articles'),
      path.resolve(process.cwd(), './.data/content/en/articles')
    );
  });

  it('languageFromMarkdownArticlesDir берёт сегмент перед articles', () => {
    assert.equal(languageFromMarkdownArticlesDir('./.data/content/en/articles'), 'en');
    assert.equal(languageFromMarkdownArticlesDir('./.data/content/ru/articles'), 'ru');
    assert.equal(languageFromMarkdownArticlesDir('D:\\content\\ru\\articles'), 'ru');
  });

  it('getConfiguredMarkdownRoots возвращает language+dir для всех localeCodes', () => {
    delete process.env.PRIVATE_MARKDOWN_ARTICLES_DIR;
    const roots = getConfiguredMarkdownRoots();
    assert.equal(roots.length, localeCodes.length);
    for (const code of localeCodes) {
      const root = roots.find((r) => r.language === code);
      assert.ok(root, `missing root for ${code}`);
      assert.equal(root.dir, getMarkdownArticlesDir(code));
    }
  });
});

describe('MarkdownProvider — чтение статей, пагинация и поиск', () => {
  let tempDir: string;
  let articlesRoot: string;
  let origCwd: string;
  let origR2Base: string | undefined;

  beforeEach(async () => {
    origCwd = process.cwd();
    origR2Base = process.env.PUBLIC_MEDIA_BASE_URL;
    process.env.PUBLIC_MEDIA_BASE_URL = 'https://cdn.example.org';

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'markdown-provider-'));
    // Matches default locale markdownArticlesDir from src/config.ts (relative to cwd)
    const configuredRel = locales[localeCodes[0]].markdownArticlesDir
      .replace(/^\.\//, '')
      .replace(/\\/g, '/');
    articlesRoot = path.join(tempDir, ...configuredRel.split('/').filter(Boolean));
    const articlesDir2026 = path.join(articlesRoot, '2026/11');
    const articlesDir2025 = path.join(articlesRoot, '2025/05');
    await fs.mkdir(articlesDir2026, { recursive: true });
    await fs.mkdir(articlesDir2025, { recursive: true });

    await fs.writeFile(
      path.join(articlesDir2026, 'first.md'),
      `---
source: https://example.org/source-1
title: Первый материал о транспорте
subtitle: Подзаголовок первого материала
date: 2026-11-10T10:00:00Z
authors: Иван Иванов (обозреватель, отдел политики), Анна Петрова
rubric: Город
genre: Репортаж
tags: транспорт, инфраструктура
coverImage: _assets/a1/cover-1.webp
featured: true
---

Вводный абзац первого текста.

![Схема маршрута](_assets/e1/e1744a527a94287346a16371ff168e3e.webp "Подпись к схеме")
`,
      'utf-8'
    );

    await fs.writeFile(
      path.join(articlesDir2026, 'second.md'),
      `---
source: https://example.org/source-2
title: Второй материал о книгах
subtitle: Подзаголовок второго материала
date: 2026-11-20T12:00:00Z
authors: Анна Петрова
rubric: Культура
genre: Интервью
tags: книги, транспорт
coverImage: ./_assets/b2/cover-2.webp
---

Вводный абзац второго текста с упоминанием типографии.
`,
      'utf-8'
    );

    await fs.writeFile(
      path.join(articlesDir2025, 'third.md'),
      `---
title: Третий материал 2025 года
subtitle: Архивный выпуск
date: 2025-05-15T08:00:00Z
authors: Пётр Сидоров (редактор, архив)
rubric: Город
genre: Разбор
tags: архив
---

Текст архивной публикации.
`,
      'utf-8'
    );

    process.chdir(tempDir);
  });

  afterEach(async () => {
    process.chdir(origCwd);
    if (origR2Base === undefined) {
      delete process.env.PUBLIC_MEDIA_BASE_URL;
    } else {
      process.env.PUBLIC_MEDIA_BASE_URL = origR2Base;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('парсит статью со всеми полями и преобразует пути _assets/...', async () => {
    const provider = new MarkdownProvider(articlesRoot);
    const article = await provider.getArticleBySlug('2026/11/first');

    assert.ok(article);
    assert.equal(article.language, localeCodes[0]);
    assert.equal(article.title, 'Первый материал о транспорте');
    assert.equal(article.subtitle, 'Подзаголовок первого материала');
    assert.equal(article.source, 'https://example.org/source-1');
    assert.equal(article.rubric.name, 'Город');
    assert.equal(article.rubric.slug, 'gorod');
    assert.equal(article.genre, 'Репортаж');
    assert.equal(article.coverImage, 'https://cdn.example.org/_assets/a1/cover-1.webp');
    assert.equal(article.authors.length, 2);
    assert.equal(article.authors[0].name, 'Иван Иванов');
    assert.equal(article.authors[0].slug, 'ivan-ivanov');
    assert.equal(article.authors[0].role, 'обозреватель, отдел политики');
    assert.equal(article.authors[1].name, 'Анна Петрова');
    assert.equal(article.authors[1].role, undefined);
    assert.ok(
      article.contentHtml.includes(
        'src="https://cdn.example.org/_assets/e1/e1744a527a94287346a16371ff168e3e.webp"'
      )
    );
    assert.ok(article.contentHtml.includes('<figcaption>Подпись к схеме</figcaption>'));
  });

  it('сортирует по дате убывания и корректно пагинирует статьи', async () => {
    const provider = new MarkdownProvider(articlesRoot);

    const page1 = await provider.getLatestArticles(1, 2);
    assert.equal(page1.total, 3);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.page, 1);
    assert.deepEqual(
      page1.items.map((a) => a.slug),
      ['2026/11/second', '2026/11/first']
    );

    const page2 = await provider.getLatestArticles(2, 2);
    assert.equal(page2.page, 2);
    assert.deepEqual(
      page2.items.map((a) => a.slug),
      ['2025/05/third']
    );

    const clamped = await provider.getLatestArticles(99, 2);
    assert.equal(clamped.page, 2);
  });

  it('считает рубрики, теги, годы архива и фильтрует статьи по тегу и году', async () => {
    const provider = new MarkdownProvider(articlesRoot);

    const rubrics = await provider.getRubricsWithCount();
    assert.equal(rubrics[0].slug, 'gorod');
    assert.equal(rubrics[0].count, 2);

    const tags = await provider.getTagsWithCount();
    const transportTag = tags.find((t) => t.slug === 'transport');
    assert.equal(transportTag?.count, 2);

    const byTag = await provider.getArticlesByTag('transport', 1, 1);
    assert.ok(byTag);
    assert.equal(byTag.result.total, 2);
    assert.equal(byTag.result.totalPages, 2);
    assert.equal(byTag.result.items[0].slug, '2026/11/second');

    const years = await provider.getArchiveYears();
    assert.deepEqual(years, [
      { year: 2026, count: 2 },
      { year: 2025, count: 1 },
    ]);

    const byYear2025 = await provider.getArticlesByYear(2025, 1, 10);
    assert.equal(byYear2025.total, 1);
    assert.equal(byYear2025.items[0].slug, '2025/05/third');
  });

  it('ищет статьи без учёта регистра по заголовку, автору, тегу и тексту', async () => {
    const provider = new MarkdownProvider(articlesRoot);

    const byAuthor = await provider.searchArticles('сидоров');
    assert.deepEqual(
      byAuthor.map((a) => a.slug),
      ['2025/05/third']
    );

    const byTag = await provider.searchArticles('ИНФРАСТРУКТУРА');
    assert.deepEqual(
      byTag.map((a) => a.slug),
      ['2026/11/first']
    );

    const byBody = await provider.searchArticles('типографии');
    assert.deepEqual(
      byBody.map((a) => a.slug),
      ['2026/11/second']
    );

    const inLocale = await provider.searchArticles('транспорт', localeCodes[0]);
    assert.ok(inLocale.every((a) => a.language === localeCodes[0]));
    const missingLocale = await provider.searchArticles('транспорт', 'xx');
    assert.equal(missingLocale.length, 0);

    const latestInLocale = await provider.getLatestArticles(1, 10, localeCodes[0]);
    assert.ok(latestInLocale.items.every((a) => a.language === localeCodes[0]));
    assert.equal(latestInLocale.total, 3);
  });

  it('кэширует loadAll по mtime и сбрасывает кэш после изменения файла', async () => {
    const provider = new MarkdownProvider(articlesRoot);
    const first = await provider.getLatestArticles(1, 10);
    const second = await provider.getLatestArticles(1, 10);
    assert.equal(first.total, 3);
    assert.equal(second.total, 3);
    assert.equal(first.items[0].slug, second.items[0].slug);

    const updatedPath = path.join(articlesRoot, '2026/11/first.md');
    const raw = await fs.readFile(updatedPath, 'utf-8');
    await fs.writeFile(
      updatedPath,
      raw.replace('Первый материал о транспорте', 'Обновлённый заголовок'),
      'utf-8'
    );

    const afterEdit = await provider.getArticleBySlug('2026/11/first');
    assert.ok(afterEdit);
    assert.equal(afterEdit.title, 'Обновлённый заголовок');
  });

  it('не падает, если .md удалён между listing и чтением', async () => {
    const provider = new MarkdownProvider(articlesRoot);
    const before = await provider.getLatestArticles(1, 10);
    assert.equal(before.total, 3);

    await fs.rm(path.join(articlesRoot, '2025/05/third.md'), { force: true });
    provider.clearCache();

    const after = await provider.getLatestArticles(1, 10);
    assert.equal(after.total, 2);
    assert.equal(
      after.items.some((a) => a.slug === '2025/05/third'),
      false
    );
  });

  it('по умолчанию читает markdownArticlesDir дефолтной локали относительно cwd', async () => {
    const provider = new MarkdownProvider();
    assert.equal(getMarkdownArticlesDir(), path.resolve(tempDir, articlesRoot));
    const page = await provider.getLatestArticles(1, 10);
    assert.equal(page.total, 3);
    assert.equal(page.items[0].slug, '2026/11/second');
  });
});
