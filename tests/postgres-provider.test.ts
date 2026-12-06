import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PostgresProvider } from '../src/lib/db/postgres';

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
    source: string;
    title: string;
    subtitle: string;
    content_html: string;
    plain_text: string;
    published_at: string;
    updated_at: string | null;
    rubric_id: string;
    genre: string;
    cover_image: string | null;
    cover_caption: string | null;
    featured: boolean;
  }>;
  article_authors: Array<{ article_id: string; author_id: string; position: number }>;
  article_tags: Array<{ article_id: string; tag_id: string }>;
}

function createMockPool(state: MockDbState) {
  /** Approximate websearch_to_tsquery: any letter/digit token must appear in haystack. */
  const articleMatchesQuery = (articleId: string, query: string): boolean => {
    const article = state.articles.find((a) => a.id === articleId);
    if (!article) return false;

    const tokens = (query.match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => t.toLowerCase());
    if (tokens.length === 0) return false;

    const rubric = state.rubrics.find((r) => r.id === article.rubric_id);
    const authors = state.article_authors
      .filter((l) => l.article_id === articleId)
      .map((l) => state.authors.find((au) => au.id === l.author_id))
      .filter(Boolean);
    const tags = state.article_tags
      .filter((l) => l.article_id === articleId)
      .map((l) => state.tags.find((t) => t.id === l.tag_id))
      .filter(Boolean);

    const haystack = [
      article.title,
      article.subtitle,
      article.genre,
      article.plain_text,
      rubric?.name ?? '',
      ...authors.map((au) => au!.name),
      ...tags.map((t) => t!.name),
    ]
      .join(' ')
      .toLowerCase();

    return tokens.some((token) => haystack.includes(token));
  };

  const toRow = (article: MockDbState['articles'][number]) => {
    const rubric = state.rubrics.find((r) => r.id === article.rubric_id);
    const authors = state.article_authors
      .filter((l) => l.article_id === article.id)
      .sort((a, b) => a.position - b.position)
      .map((l) => state.authors.find((au) => au.id === l.author_id))
      .filter(Boolean)
      .map((au) => ({
        id: au!.id,
        language: au!.language,
        slug: au!.slug,
        name: au!.name,
        role: au!.role ?? undefined,
        bio: au!.bio ?? undefined,
        avatar: au!.avatar ?? undefined,
      }));
    const tags = state.article_tags
      .filter((l) => l.article_id === article.id)
      .map((l) => state.tags.find((t) => t.id === l.tag_id))
      .filter(Boolean)
      .map((t) => ({ language: t!.language, slug: t!.slug, name: t!.name }));

    return {
      id: article.id,
      language: article.language,
      slug: article.slug,
      title: article.title,
      subtitle: article.subtitle,
      content_html: article.content_html,
      raw_text: article.plain_text,
      published_at: article.published_at,
      updated_at: article.updated_at,
      genre: article.genre,
      source: article.source,
      cover_image: article.cover_image,
      cover_caption: article.cover_caption,
      featured: article.featured,
      rubric_slug: rubric?.slug ?? null,
      rubric_name: rubric?.name ?? null,
      rubric_language: rubric?.language ?? article.language,
      authors,
      tags,
    };
  };

  return {
    query: async (sql: string, params: unknown[] = []) => {
      const isSearch = /websearch_to_tsquery|search_vector/i.test(sql);
      const isCount = /COUNT\(\*\)/i.test(sql);

      if (isSearch) {
        const limitIdx = params.findIndex((p) => typeof p === 'number');
        const stringParams = (limitIdx === -1 ? params : params.slice(0, limitIdx)).filter(
          (p): p is string => typeof p === 'string'
        );
        // Args are [language?, query]
        const query = stringParams[stringParams.length - 1] ?? '';
        const language =
          stringParams.length > 1 ? stringParams[0] : undefined;

        let matched = state.articles.filter(
          (a) =>
            (!language || a.language === language) && articleMatchesQuery(a.id, query)
        );
        matched = [...matched].sort((a, b) => b.published_at.localeCompare(a.published_at));

        if (isCount) {
          return { rows: [{ total: matched.length }] };
        }

        let rows = matched.map(toRow);
        if (limitIdx !== -1) {
          const limit = Number(params[limitIdx]);
          const offset = Number(params[limitIdx + 1] ?? 0);
          rows = rows.slice(offset, offset + limit);
        }

        return { rows };
      }

      return { rows: [] };
    },
  };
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

describe('PostgresProvider — поиск', () => {
  it('находит статьи по имени автора и тегу даже при отсутствии слова в тексте статьи', async () => {
    const provider = new PostgresProvider(createMockPool(buildSeedState()) as never);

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
    const provider = new PostgresProvider(createMockPool(buildSeedState()) as never);

    const results = await provider.searchArticles('Иван, (политика)%_*');
    assert.deepEqual(
      results.map((a) => a.slug),
      ['new-books', 'old-transport']
    );
  });

  it('пагинирует результаты поиска без потери total', async () => {
    const provider = new PostgresProvider(createMockPool(buildSeedState()) as never);

    const page1 = await provider.searchArticlesPaginated('Транспорт', 1, 1);
    assert.equal(page1.total, 2);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.items.length, 1);
    assert.equal(page1.items[0].slug, 'mid-transport');

    const page2 = await provider.searchArticlesPaginated('Транспорт', 2, 1);
    assert.equal(page2.items[0].slug, 'old-transport');
  });
});
