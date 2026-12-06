import fs from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { marked } from 'marked';
import { localeCodes, locales, type LocaleCode } from '@/config';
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
import { defaultAuthorName, defaultRubricName, defaultRubricSlug } from '@/lib/contentFallbacks';
import { readEnv } from '@/lib/env';
import { normalizeAssetHref, splitAuthorsWithRoles, splitDelimitedField } from '@/lib/frontmatter';
import { deriveBreaking } from '@/lib/breaking';
import { resolvePublishedAt } from '@/lib/publicationDate';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';
import { toSlug } from '@/lib/translit';

export { normalizeAssetHref, splitAuthorsWithRoles, splitDelimitedField };

/** Resolve a markdown articles root path (relative to cwd or absolute). */
export function resolveMarkdownArticlesDir(configured: string): string {
  const fallback = locales[localeCodes[0]].markdownArticlesDir;
  const raw = (configured || fallback).trim().replace(/^['"]|['"]$/g, '');
  const cleaned = raw || fallback;
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(process.cwd(), cleaned);
}

/** `PRIVATE_MARKDOWN_ARTICLES_DIR` when set; else per-locale `markdownArticlesDir` from config. */
export function getMarkdownArticlesDir(locale: LocaleCode = localeCodes[0]): string {
  const fromEnv = readEnv('PRIVATE_MARKDOWN_ARTICLES_DIR');
  if (fromEnv) {
    return resolveMarkdownArticlesDir(fromEnv);
  }
  return resolveMarkdownArticlesDir(locales[locale].markdownArticlesDir);
}

/**
 * Language code = path segment immediately before `articles`
 * (e.g. `./src/content/en/articles` → `en`). Falls back to the default locale.
 */
export function languageFromMarkdownArticlesDir(configured: string): string {
  const normalized = configured.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  const articlesIdx = parts.lastIndexOf('articles');
  if (articlesIdx > 0) {
    const candidate = parts[articlesIdx - 1];
    if ((localeCodes as readonly string[]).includes(candidate)) {
      return candidate;
    }
    if (candidate && candidate !== 'content' && candidate !== 'src') {
      return candidate;
    }
  }
  return localeCodes[0];
}

export type MarkdownArticlesRoot = {
  language: string;
  dir: string;
};

export function getConfiguredMarkdownRoots(): MarkdownArticlesRoot[] {
  const fromEnv = readEnv('PRIVATE_MARKDOWN_ARTICLES_DIR');
  if (fromEnv) {
    return [
      {
        language: languageFromMarkdownArticlesDir(fromEnv),
        dir: resolveMarkdownArticlesDir(fromEnv),
      },
    ];
  }

  return localeCodes.map((code) => ({
    language: languageFromMarkdownArticlesDir(locales[code].markdownArticlesDir),
    dir: getMarkdownArticlesDir(code),
  }));
}

function defaultArticlesDir(): string {
  return getMarkdownArticlesDir(localeCodes[0]);
}

const renderer = new marked.Renderer();
renderer.image = ({ href, title, text }) => {
  const src = normalizeAssetHref(href) || href || '';
  const caption = title ? `<figcaption>${title}</figcaption>` : '';
  return `<figure><img src="${src}" alt="${text || ''}" loading="lazy" />${caption}</figure>`;
};
marked.use({ renderer });

function parseRubric(rawRubric: unknown, language: string): Rubric {
  const name = (typeof rawRubric === 'string' && rawRubric.trim()) || defaultRubricName(language);
  const slug = toSlug(name) || defaultRubricSlug(language);
  return { slug, name, language };
}

function parseAuthors(rawAuthors: unknown, language: string): Author[] {
  const entries = splitAuthorsWithRoles(rawAuthors);
  const effectiveEntries =
    entries.length > 0 ? entries : [{ name: defaultAuthorName(language), role: undefined }];

  return effectiveEntries.map((entry, idx) => ({
    slug: toSlug(entry.name) || `author-${idx + 1}`,
    name: entry.name,
    language,
    role: entry.role,
  }));
}

function parseTags(rawTags: unknown, language: string): Tag[] {
  return splitDelimitedField(rawTags).map((name, idx) => ({
    slug: toSlug(name) || `tag-${idx + 1}`,
    name,
    language,
  }));
}

export function buildSlugFromFilePath(
  fullFilePath: string,
  articlesDir: string = defaultArticlesDir()
): string {
  const rel = path.relative(articlesDir, fullFilePath);
  return rel
    .replace(/\.md$/i, '')
    .split(path.sep)
    .join('/')
    .replace(/^\/+|\/+$/g, '');
}

async function collectMarkdownFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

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

function shouldWarnEmptyMarkdownDir(): boolean {
  // Vercel sets VERCEL=1 even when NODE_ENV is unset/non-production.
  return process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
}

export class MarkdownProvider implements DataProvider {
  private readonly roots: MarkdownArticlesRoot[];
  private cache: { fingerprint: string; articles: Article[] } | null = null;
  private warnedEmptyRoots = new Set<string>();

  constructor(articlesDirOrRoots?: string | MarkdownArticlesRoot[]) {
    if (Array.isArray(articlesDirOrRoots)) {
      this.roots = articlesDirOrRoots;
    } else if (typeof articlesDirOrRoots === 'string') {
      this.roots = [
        {
          language: languageFromMarkdownArticlesDir(articlesDirOrRoots),
          dir: articlesDirOrRoots,
        },
      ];
    } else {
      this.roots = getConfiguredMarkdownRoots();
    }
  }

  /** Invalidate in-memory cache (useful in tests / after migrations). */
  clearCache(): void {
    this.cache = null;
    this.warnedEmptyRoots.clear();
  }

  /**
   * Stat each listed file; skip paths that disappeared or became unreadable
   * between directory listing and fingerprinting (deploy / watcher races).
   */
  private async fingerprintFiles(
    files: string[]
  ): Promise<{ fingerprint: string; existing: string[] }> {
    const results = await Promise.all(
      files.map(async (filePath) => {
        try {
          const stat = await fs.stat(filePath);
          if (!stat.isFile()) return null;
          return {
            filePath,
            part: `${filePath}:${stat.mtimeMs}:${stat.size}`,
          };
        } catch {
          return null;
        }
      })
    );

    const present = results.filter(
      (row): row is { filePath: string; part: string } => row !== null
    );
    const parts = present.map((row) => row.part).sort();
    return {
      fingerprint: `${present.length}|${parts.join('|')}`,
      existing: present.map((row) => row.filePath),
    };
  }

  private async parseArticleFile(
    filePath: string,
    root: MarkdownArticlesRoot
  ): Promise<Article | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      const { data, content } = matter(raw);

      const slug = buildSlugFromFilePath(filePath, root.dir);
      const language = root.language;
      const rubric = parseRubric(data.rubric, language);
      const authors = parseAuthors(data.authors, language);
      const tags = parseTags(data.tags, language);
      const contentHtml = sanitizeArticleHtml(await marked.parse(content));
      const rawDate = data.date || data.publishedAt;
      const publishedAt = resolvePublishedAt(slug, rawDate ? String(rawDate) : null);
      const updatedAt = data.updatedAt ? new Date(String(data.updatedAt)) : undefined;

      return {
        id: `${language}:${slug}`,
        language,
        slug,
        title: String(data.title || slug),
        subtitle: String(data.subtitle || ''),
        contentHtml,
        rawText: content,
        publishedAt,
        updatedAt,
        rubric,
        genre: String(data.genre || '').trim(),
        source: data.source ? String(data.source).trim() : undefined,
        tags,
        authors,
        author: authors[0],
        coverImage: normalizeAssetHref(data.coverImage ? String(data.coverImage) : undefined),
        coverCaption: data.coverCaption ? String(data.coverCaption).trim() : undefined,
        featured: Boolean(data.featured),
        draft: Boolean(data.draft),
        breaking: deriveBreaking({
          breaking: Boolean(data.breaking),
          genre: String(data.genre || '').trim(),
          tags,
        }),
      } satisfies Article;
    } catch {
      // File removed or unreadable after fingerprint — skip rather than fail the page.
      return null;
    }
  }

  private async loadAll(): Promise<Article[]> {
    const listed: Array<{ root: MarkdownArticlesRoot; filePath: string }> = [];
    for (const root of this.roots) {
      const mdFiles = await collectMarkdownFiles(root.dir);
      if (
        mdFiles.length === 0 &&
        shouldWarnEmptyMarkdownDir() &&
        !this.warnedEmptyRoots.has(root.dir)
      ) {
        this.warnedEmptyRoots.add(root.dir);
        console.warn(
          `[markdown] No .md files under "${root.dir}" (language=${root.language}). ` +
            `On Vercel, ensure adapter includeFiles covers "${root.dir}/**/*.md".`
        );
      }
      for (const filePath of mdFiles) {
        listed.push({ root, filePath });
      }
    }

    const { fingerprint, existing } = await this.fingerprintFiles(
      listed.map((row) => row.filePath)
    );

    if (this.cache?.fingerprint === fingerprint) {
      return this.cache.articles;
    }

    const existingSet = new Set(existing);
    const parsed = await Promise.all(
      listed
        .filter((row) => existingSet.has(row.filePath))
        .map((row) => this.parseArticleFile(row.filePath, row.root))
    );
    const articles = parsed
      .filter((article): article is Article => article !== null)
      .filter((article) => !article.draft);

    const sorted = articles.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    this.cache = { fingerprint, articles: sorted };
    return sorted;
  }

  private paginate<T>(items: T[], page: number, pageSize: number): PaginatedResult<T> {
    const safePageSize = Math.max(1, pageSize);
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * safePageSize;
    return {
      items: items.slice(start, start + safePageSize),
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages,
    };
  }

  private async loadAuthorsWithCount(language?: string): Promise<AuthorWithCount[]> {
    const all = await this.loadAll();
    const scoped = language ? all.filter((a) => a.language === language) : all;
    const map = new Map<string, AuthorWithCount>();

    for (const article of scoped) {
      for (const author of article.authors) {
        const existing = map.get(author.slug);
        if (!existing) {
          map.set(author.slug, { ...author, articleCount: 1 });
        } else {
          existing.articleCount += 1;
          if (!existing.role && author.role) {
            existing.role = author.role;
          }
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.articleCount - a.articleCount || a.name.localeCompare(b.name, 'ru')
    );
  }

  async getLatestArticles(
    page: number,
    pageSize: number,
    language?: string
  ): Promise<PaginatedResult<Article>> {
    const all = await this.loadAll();
    const scoped = language ? all.filter((a) => a.language === language) : all;
    return this.paginate(scoped, page, pageSize);
  }

  async getArticleBySlug(slug: string, language?: string): Promise<Article | null> {
    const cleanSlug = slug.replace(/^\/+|\/+$/g, '');
    const all = await this.loadAll();
    if (language) {
      return all.find((a) => a.slug === cleanSlug && a.language === language) || null;
    }
    return all.find((a) => a.slug === cleanSlug) || null;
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
    const authors = await this.loadAuthorsWithCount(language);
    return this.paginate(authors, page, pageSize);
  }

  async getAuthorBySlug(
    slug: string,
    language?: string
  ): Promise<{ author: Author; articles: Article[] } | null> {
    const all = await this.loadAll();
    const articles = all.filter(
      (a) => a.authors.some((au) => au.slug === slug) && (!language || a.language === language)
    );
    if (!articles.length) return null;
    const author = articles[0].authors.find((au) => au.slug === slug) || articles[0].author;
    return { author, articles };
  }

  async getAuthorBySlugPaginated(
    slug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<AuthorArticlesResult | null> {
    const data = await this.getAuthorBySlug(slug, language);
    if (!data) return null;

    return {
      author: data.author,
      result: this.paginate(data.articles, page, pageSize),
    };
  }

  async getRubricsWithCount(language?: string): Promise<RubricWithCount[]> {
    const all = await this.loadAll();
    const scoped = language ? all.filter((a) => a.language === language) : all;
    const map = new Map<string, RubricWithCount>();

    for (const article of scoped) {
      const existing = map.get(article.rubric.slug);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(article.rubric.slug, { ...article.rubric, count: 1 });
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru')
    );
  }

  async getTagsWithCount(language?: string): Promise<TagWithCount[]> {
    const all = await this.loadAll();
    const scoped = language ? all.filter((a) => a.language === language) : all;
    const map = new Map<string, TagWithCount>();

    for (const article of scoped) {
      for (const tag of article.tags) {
        const existing = map.get(tag.slug);
        if (existing) {
          existing.count += 1;
        } else {
          map.set(tag.slug, { ...tag, count: 1 });
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru')
    );
  }

  async getArticlesByRubric(
    rubricSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ rubric: Rubric; result: PaginatedResult<Article> } | null> {
    const all = await this.loadAll();
    const matched = all.filter(
      (a) => a.rubric.slug === rubricSlug && (!language || a.language === language)
    );
    if (!matched.length) return null;

    return {
      rubric: matched[0].rubric,
      result: this.paginate(matched, page, pageSize),
    };
  }

  async getArticlesByTag(
    tagSlug: string,
    page: number,
    pageSize: number,
    language?: string
  ): Promise<{ tag: Tag; result: PaginatedResult<Article> } | null> {
    const all = await this.loadAll();
    const matched = all.filter(
      (a) => a.tags.some((t) => t.slug === tagSlug) && (!language || a.language === language)
    );
    if (!matched.length) return null;

    const tag = matched[0].tags.find((t) => t.slug === tagSlug)!;
    return {
      tag,
      result: this.paginate(matched, page, pageSize),
    };
  }

  async getArchiveYears(language?: string): Promise<{ year: number; count: number }[]> {
    const all = await this.loadAll();
    const scoped = language ? all.filter((a) => a.language === language) : all;
    const counts = new Map<number, number>();
    for (const a of scoped) {
      const y = a.publishedAt.getFullYear();
      counts.set(y, (counts.get(y) || 0) + 1);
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
    const all = await this.loadAll();
    const filtered = all.filter(
      (a) => a.publishedAt.getFullYear() === year && (!language || a.language === language)
    );
    return this.paginate(filtered, page, pageSize);
  }

  async searchArticles(
    query: string,
    language?: string,
    options?: SearchQueryOptions
  ): Promise<Article[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const all = await this.loadAll();
    const scoped = language ? all.filter((a) => a.language === language) : all;
    const matched = scoped
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.subtitle.toLowerCase().includes(q) ||
          a.rubric.name.toLowerCase().includes(q) ||
          a.genre.toLowerCase().includes(q) ||
          a.tags.some((t) => t.name.toLowerCase().includes(q)) ||
          a.authors.some((au) => au.name.toLowerCase().includes(q)) ||
          (a.rawText && a.rawText.toLowerCase().includes(q))
      )
      .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    if (options?.includeBody === true) return matched;
    return matched.map((a) => ({ ...a, contentHtml: '', rawText: undefined }));
  }

  async searchArticlesPaginated(
    query: string,
    page: number,
    pageSize: number,
    language?: string,
    options?: SearchQueryOptions
  ): Promise<PaginatedResult<Article>> {
    const matched = await this.searchArticles(query, language, options);
    return this.paginate(matched, page, pageSize);
  }

  async getAllArticlesForFeeds(
    language?: string,
    options?: FeedQueryOptions
  ): Promise<Article[]> {
    const all = await this.loadAll();
    let items = language ? all.filter((a) => a.language === language) : all;
    if (typeof options?.limit === 'number' && options.limit > 0) {
      items = items.slice(0, Math.floor(options.limit));
    }
    if (options?.includeBody === false) {
      items = items.map((a) => ({ ...a, contentHtml: '', rawText: undefined }));
    }
    return items;
  }
}
