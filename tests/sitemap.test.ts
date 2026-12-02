import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  articleSitemapDate,
  buildSitemapLastmodIndex,
  lastmodFromIndex,
  toSitemapLastmod,
} from '../src/lib/sitemap.ts';
import type { Article } from '../src/lib/types.ts';

const authorA = { slug: 'maya', name: 'Maya', language: 'ru' };
const authorB = { slug: 'jonah', name: 'Jonah', language: 'ru' };
const rubric = { slug: 'gorod', name: 'Город', language: 'ru' };

function article(partial: Partial<Article>): Article {
  return {
    id: '1',
    language: 'ru',
    slug: '2026/01/a',
    title: 'T',
    subtitle: '',
    contentHtml: '<p>x</p>',
    publishedAt: new Date('2026-01-10T00:00:00Z'),
    rubric,
    genre: '',
    tags: [{ slug: 'transport', name: 'транспорт', language: 'ru' }],
    authors: [authorA],
    author: authorA,
    featured: false,
    breaking: false,
    ...partial,
  };
}

describe('sitemap lastmod helpers', () => {
  it('prefers updatedAt over publishedAt', () => {
    const a = article({
      publishedAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-03-15T00:00:00Z'),
    });
    assert.equal(toSitemapLastmod(articleSitemapDate(a)), '2026-03-15');
  });

  it('indexes locale, author, rubric, tag and year from the corpus', () => {
    const older = article({
      publishedAt: new Date('2025-06-01T00:00:00Z'),
      authors: [authorA],
      author: authorA,
      tags: [{ slug: 'transport', name: 'транспорт', language: 'ru' }],
    });
    const newer = article({
      id: '2',
      slug: '2026/03/b',
      publishedAt: new Date('2026-03-18T00:00:00Z'),
      updatedAt: new Date('2026-03-20T00:00:00Z'),
      authors: [authorA, authorB],
      author: authorA,
      tags: [
        { slug: 'transport', name: 'транспорт', language: 'ru' },
        { slug: 'city', name: 'город', language: 'ru' },
      ],
    });

    const index = buildSitemapLastmodIndex([older, newer]);

    assert.equal(toSitemapLastmod(index.byLocale.get('ru')), '2026-03-20');
    assert.equal(lastmodFromIndex(index.byAuthor, 'ru', 'maya'), '2026-03-20');
    assert.equal(lastmodFromIndex(index.byAuthor, 'ru', 'jonah'), '2026-03-20');
    assert.equal(lastmodFromIndex(index.byRubric, 'ru', 'gorod'), '2026-03-20');
    assert.equal(lastmodFromIndex(index.byTag, 'ru', 'transport'), '2026-03-20');
    assert.equal(lastmodFromIndex(index.byTag, 'ru', 'city'), '2026-03-20');
    assert.equal(lastmodFromIndex(index.byYear, 'ru', 2025), '2025-06-01');
    assert.equal(lastmodFromIndex(index.byYear, 'ru', 2026), '2026-03-20');
  });
});
