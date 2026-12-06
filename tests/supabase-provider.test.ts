import 'dotenv/config';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseProvider } from '../src/lib/db/supabase';

/** Split PostgREST `.or()` expressions on commas outside quoted values (supports `\"`). */
function splitOrClauses(expr: string): string[] {
  const clauses: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inQuotes) {
      current += ch;
      if (ch === '\\' && i + 1 < expr.length) {
        current += expr[++i];
        continue;
      }
      if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      current += ch;
      continue;
    }

    if (ch === ',') {
      if (current) clauses.push(current);
      current = '';
      continue;
    }

    current += ch;
  }

  if (current) clauses.push(current);
  return clauses.length > 0 ? clauses : [expr];
}

function unquoteFilterValue(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(.)/g, '$1');
  }
  return raw;
}

interface MockDbState {
  rubrics: Array<{ id: string; language: string; slug: string; name: string }>;
  authors: Array<{
    id: string;
    language: string;
    slug: string;
    name: string;
    role: string | null;
    bio: string | null;
    avatar: string | null;
  }>;
  tags: Array<{ id: string; language: string; slug: string; name: string }>;
  articles: Array<{
    id: string;
    language: string;
    slug: string;
    source: string | null;
    title: string;
    subtitle: string | null;
    content_html: string | null;
    plain_text: string | null;
    published_at: string;
    updated_at: string | null;
    rubric_id: string;
    genre: string | null;
    cover_image: string | null;
    cover_caption: string | null;
    featured: boolean | null;
    draft: boolean;
  }>;
  article_authors: Array<{ article_id: string; author_id: string; position: number }>;
  article_tags: Array<{ article_id: string; tag_id: string }>;
}

function createMockSupabaseClient(state: MockDbState): SupabaseClient {
  function hydrateArticleRow(art: MockDbState['articles'][number]) {
    const rubric = state.rubrics.find((r) => r.id === art.rubric_id) ?? null;

    const authorLinks = state.article_authors
      .filter((l) => l.article_id === art.id)
      .sort((a, b) => a.position - b.position)
      .map((l) => ({
        position: l.position,
        authors: state.authors.find((au) => au.id === l.author_id) ?? null,
      }));

    const tagLinks = state.article_tags
      .filter((l) => l.article_id === art.id)
      .map((l) => ({
        tags: state.tags.find((t) => t.id === l.tag_id) ?? null,
      }));

    return {
      ...art,
      rubrics: rubric,
      article_authors: authorLinks,
      article_tags: tagLinks,
    };
  }

  class MockQueryBuilder {
    private table: keyof MockDbState;
    private filters: Array<(row: Record<string, unknown>) => boolean> = [];
    private orderField: string | null = null;
    private orderAsc = true;
    private rangeBounds: [number, number] | null = null;
    private singleMode: 'none' | 'maybeSingle' = 'none';

    constructor(table: keyof MockDbState) {
      this.table = table;
    }

    select(_columns?: string, _opts?: { count?: string; head?: boolean }) {
      return this;
    }

    eq(col: string, val: unknown) {
      this.filters.push((row) => row[col] === val);
      return this;
    }

    in(col: string, vals: unknown[]) {
      const set = new Set(vals);
      this.filters.push((row) => set.has(row[col]));
      return this;
    }

    gte(col: string, val: string) {
      this.filters.push((row) => String(row[col] ?? '') >= val);
      return this;
    }

    lt(col: string, val: string) {
      this.filters.push((row) => String(row[col] ?? '') < val);
      return this;
    }

    ilike(col: string, pattern: string) {
      const needle = pattern.replace(/%/g, '').toLowerCase();
      this.filters.push((row) =>
        String(row[col] ?? '')
          .toLowerCase()
          .includes(needle)
      );
      return this;
    }

    or(expr: string) {
      const clauses = splitOrClauses(expr);
      this.filters.push((row) =>
        clauses.some((clause) => {
          const ilikeMatch = clause.match(/^([^.]+)\.ilike\.(.+)$/);
          if (ilikeMatch) {
            const [, col, rawPat] = ilikeMatch;
            const needle = unquoteFilterValue(rawPat).replace(/%/g, '').toLowerCase();
            return String(row[col] ?? '')
              .toLowerCase()
              .includes(needle);
          }

          const eqMatch = clause.match(/^([^.]+)\.eq\.(.+)$/);
          if (eqMatch) {
            const [, col, rawVal] = eqMatch;
            return String(row[col] ?? '') === unquoteFilterValue(rawVal);
          }

          return false;
        })
      );
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orderField = col;
      this.orderAsc = opts?.ascending ?? true;
      return this;
    }

    range(from: number, to: number) {
      this.rangeBounds = [from, to];
      return this;
    }

    maybeSingle() {
      this.singleMode = 'maybeSingle';
      return this;
    }

    private execute() {
      let rows = [...state[this.table]] as Array<Record<string, unknown>>;

      for (const fn of this.filters) {
        rows = rows.filter(fn);
      }

      if (this.orderField) {
        const field = this.orderField;
        const dir = this.orderAsc ? 1 : -1;
        rows.sort((a, b) => {
          const av = String(a[field] ?? '');
          const bv = String(b[field] ?? '');
          return av.localeCompare(bv) * dir;
        });
      }

      const totalCount = rows.length;

      if (this.rangeBounds) {
        const [from, to] = this.rangeBounds;
        rows = rows.slice(from, to + 1);
      }

      if (this.table === 'articles') {
        rows = rows.map((r) => hydrateArticleRow(r as unknown as MockDbState['articles'][number]));
      }

      if (this.singleMode === 'maybeSingle') {
        return { data: rows[0] ?? null, error: null, count: totalCount };
      }

      return { data: rows, error: null, count: totalCount };
    }

    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?:
        | ((value: {
            data: unknown;
            error: null;
            count: number;
          }) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  async function searchArticlesRpc(args: {
    p_query?: string;
    p_language?: string | null;
    p_limit?: number | null;
    p_offset?: number | null;
  }) {
    const q = String(args.p_query ?? '')
      .trim()
      .toLowerCase();
    if (!q) return { data: [], error: null };

    const tokens = q.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const haystackFor = (art: MockDbState['articles'][number]) => {
      const rubric = state.rubrics.find((r) => r.id === art.rubric_id);
      const authors = state.article_authors
        .filter((l) => l.article_id === art.id)
        .map((l) => state.authors.find((au) => au.id === l.author_id))
        .filter(Boolean)
        .map((au) => `${au!.name} ${au!.role ?? ''}`)
        .join(' ');
      const tags = state.article_tags
        .filter((l) => l.article_id === art.id)
        .map((l) => state.tags.find((t) => t.id === l.tag_id)?.name ?? '')
        .join(' ');
      return [
        art.title,
        art.subtitle,
        art.genre,
        art.plain_text,
        rubric?.name,
        authors,
        tags,
      ]
        .join(' ')
        .toLowerCase();
    };

    let hits = state.articles.filter((art) => {
      if (art.draft) return false;
      if (args.p_language && art.language !== args.p_language) return false;
      const hay = haystackFor(art);
      // OR tokens: mirrors loose FTS / legacy ilike behavior for punctuation-heavy queries.
      return tokens.length > 0 ? tokens.some((tok) => hay.includes(tok)) : hay.includes(q);
    });
    hits.sort((a, b) => b.published_at.localeCompare(a.published_at));
    const total = hits.length;
    const offset = Math.max(0, Number(args.p_offset ?? 0));
    const limit = args.p_limit == null ? hits.length : Math.max(0, Number(args.p_limit));
    hits = hits.slice(offset, offset + limit);
    return {
      data: hits.map((art) => ({
        id: art.id,
        rank: 1,
        published_at: art.published_at,
        total_count: total,
      })),
      error: null,
    };
  }

  return {
    from: (table: string) => new MockQueryBuilder(table as keyof MockDbState),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'search_articles') {
        return searchArticlesRpc(args as Parameters<typeof searchArticlesRpc>[0]);
      }
      return { data: null, error: { message: `unknown rpc ${fn}` } };
    },
  } as unknown as SupabaseClient;
}

function buildSeedState(): MockDbState {
  return {
    rubrics: [
      { id: 'r1', language: 'en', slug: 'gorod', name: 'Город' },
      { id: 'r2', language: 'en', slug: 'kultura', name: 'Культура' },
    ],
    authors: [
      {
        id: 'au1',
        language: 'en',
        slug: 'ivan-ivanov',
        name: 'Иван Иванов',
        role: 'обозреватель, отдел политики',
        bio: null,
        avatar: null,
      },
      {
        id: 'au2',
        language: 'en',
        slug: 'anna-petrova',
        name: 'Анна Петрова',
        role: null,
        bio: null,
        avatar: null,
      },
    ],
    tags: [
      { id: 't1', language: 'en', slug: 'transport', name: 'Транспорт' },
      { id: 't2', language: 'en', slug: 'knigi', name: 'Книги' },
    ],
    articles: [
      {
        id: 'art1',
        language: 'en',
        slug: 'old-transport',
        source: '',
        title: 'Старый обзор',
        subtitle: '',
        content_html: '<p>Текст</p>',
        plain_text: 'Текст',
        published_at: '2026-09-01T10:00:00.000Z',
        updated_at: null,
        rubric_id: 'r1',
        genre: 'Заметка',
        cover_image: null,
        cover_caption: null,
        featured: false,
        draft: false,
      },
      {
        id: 'art2',
        language: 'en',
        slug: 'mid-transport',
        source: '',
        title: 'Средний обзор',
        subtitle: '',
        content_html: '<p>Текст</p>',
        plain_text: 'Текст',
        published_at: '2026-10-15T10:00:00.000Z',
        updated_at: null,
        rubric_id: 'r1',
        genre: 'Репортаж',
        cover_image: null,
        cover_caption: null,
        featured: false,
        draft: false,
      },
      {
        id: 'art3',
        language: 'en',
        slug: 'new-books',
        source: 'https://example.org/books',
        title: 'Независимые издательства',
        subtitle: '',
        content_html: '<p>Текст</p>',
        plain_text: 'Текст',
        published_at: '2026-11-20T10:00:00.000Z',
        updated_at: null,
        rubric_id: 'r2',
        genre: 'Интервью',
        cover_image: null,
        cover_caption: null,
        featured: true,
        draft: false,
      },
    ],
    article_authors: [
      { article_id: 'art1', author_id: 'au1', position: 0 },
      { article_id: 'art1', author_id: 'au2', position: 1 },
      { article_id: 'art2', author_id: 'au2', position: 0 },
      { article_id: 'art3', author_id: 'au1', position: 0 },
    ],
    article_tags: [
      { article_id: 'art1', tag_id: 't1' },
      { article_id: 'art2', tag_id: 't1' },
      { article_id: 'art3', tag_id: 't2' },
    ],
  };
}

describe('SupabaseProvider — пагинация по тегам и поиск', () => {
  it('сортирует статьи по дате перед разбиением на страницы в getArticlesByTag', async () => {
    const provider = new SupabaseProvider(createMockSupabaseClient(buildSeedState()));

    const page1 = await provider.getArticlesByTag('transport', 1, 1);
    assert.ok(page1);
    assert.equal(page1.result.total, 2);
    assert.equal(page1.result.totalPages, 2);
    assert.equal(page1.result.items.length, 1);
    assert.equal(page1.result.items[0].slug, 'mid-transport');

    const page2 = await provider.getArticlesByTag('transport', 2, 1);
    assert.ok(page2);
    assert.equal(page2.result.items[0].slug, 'old-transport');
    assert.equal(page2.result.items[0].authors[0].role, 'обозреватель, отдел политики');
  });

  it('находит статьи по имени автора и тегу даже при отсутствии слова в тексте статьи', async () => {
    const provider = new SupabaseProvider(createMockSupabaseClient(buildSeedState()));

    const byAuthor = await provider.searchArticles('Анна Петрова');
    assert.deepEqual(
      byAuthor.map((a) => a.slug),
      ['mid-transport', 'old-transport']
    );

    const byTag = await provider.searchArticles('Книги');
    assert.deepEqual(
      byTag.map((a) => a.slug),
      ['new-books']
    );
  });

  it('безопасно обрабатывает спецсимволы в поисковом запросе', async () => {
    const provider = new SupabaseProvider(createMockSupabaseClient(buildSeedState()));

    const results = await provider.searchArticles('Иван, (политика)%_*');
    assert.deepEqual(
      results.map((a) => a.slug),
      ['new-books', 'old-transport']
    );
  });
});

describe('splitOrClauses — PostgREST .or() mock parser', () => {
  it('не рвёт quoted-значения по запятой', () => {
    assert.deepEqual(splitOrClauses('title.ilike."%foo,bar%",subtitle.ilike."%foo,bar%"'), [
      'title.ilike."%foo,bar%"',
      'subtitle.ilike."%foo,bar%"',
    ]);
  });

  it('корректно обрабатывает экранированные кавычки внутри quoted-значения', () => {
    const expr = 'title.ilike."%escaped\\"quote%",subtitle.ilike."%ok%"';
    assert.deepEqual(splitOrClauses(expr), [
      'title.ilike."%escaped\\"quote%"',
      'subtitle.ilike."%ok%"',
    ]);
    assert.equal(unquoteFilterValue('"%escaped\\"quote%"'), '%escaped"quote%');
  });
});
