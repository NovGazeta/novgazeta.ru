import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deriveBreaking, pickActiveBreaking } from '../src/lib/breaking.ts';
import type { Article, Author, Rubric } from '../src/lib/types.ts';

const author: Author = { slug: 'ivan', name: 'Иван', language: 'en' };
const rubric: Rubric = { slug: 'politics', name: 'Политика', language: 'en' };

function article(partial: Partial<Article> & Pick<Article, 'id' | 'slug' | 'title'>): Article {
  return {
    language: 'en',
    subtitle: '',
    contentHtml: '',
    publishedAt: new Date('2024-01-01'),
    rubric,
    genre: '',
    tags: [],
    authors: [author],
    author,
    featured: false,
    breaking: false,
    ...partial,
  };
}

describe('deriveBreaking', () => {
  it('honors explicit flag, genre, and tags', () => {
    assert.equal(deriveBreaking({ breaking: true, genre: '', tags: [] }), true);
    assert.equal(deriveBreaking({ genre: 'Срочно', tags: [] }), true);
    assert.equal(
      deriveBreaking({ genre: '', tags: [{ slug: 'srochno', name: 'срочно', language: 'en' }] }),
      true
    );
    assert.equal(
      deriveBreaking({
        genre: 'Репортаж',
        tags: [{ slug: 'city', name: 'город', language: 'en' }],
      }),
      false
    );
  });
});

describe('pickActiveBreaking', () => {
  it('returns newest breaking within the window', () => {
    const now = Date.parse('2024-06-10T12:00:00Z');
    const fresh = article({
      id: '1',
      slug: 'fresh',
      title: 'Fresh',
      breaking: true,
      publishedAt: new Date('2024-06-09T12:00:00Z'),
    });
    const older = article({
      id: '2',
      slug: 'older',
      title: 'Older',
      breaking: true,
      publishedAt: new Date('2024-06-01T12:00:00Z'),
    });
    const stale = article({
      id: '3',
      slug: 'stale',
      title: 'Stale',
      breaking: true,
      publishedAt: new Date('2024-05-01T12:00:00Z'),
    });

    assert.equal(pickActiveBreaking([older, stale, fresh], now)?.slug, 'fresh');
  });
});
