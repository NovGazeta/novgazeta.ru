import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { orderHomeFeed, pickRelatedArticles } from '../src/lib/related.ts';
import type { Article, Author, Rubric, Tag } from '../src/lib/types.ts';

const author: Author = { slug: 'ivan', name: 'Иван', language: 'en' };
const politics: Rubric = { slug: 'politics', name: 'Политика', language: 'en' };
const culture: Rubric = { slug: 'culture', name: 'Культура', language: 'en' };
const war: Tag = { slug: 'war', name: 'война', language: 'en' };
const art: Tag = { slug: 'art', name: 'искусство', language: 'en' };

function article(partial: Partial<Article> & Pick<Article, 'id' | 'slug' | 'title'>): Article {
  return {
    language: 'en',
    subtitle: '',
    contentHtml: '',
    publishedAt: new Date('2024-01-01'),
    rubric: politics,
    genre: 'статья',
    tags: [],
    authors: [author],
    author,
    featured: false,
    breaking: false,
    ...partial,
  };
}

describe('pickRelatedArticles', () => {
  it('ranks by rubric and shared tags, excludes current', () => {
    const current = article({
      id: '1',
      slug: 'current',
      title: 'Current',
      tags: [war, art],
      publishedAt: new Date('2024-06-01'),
    });

    const sameRubricTag = article({
      id: '2',
      slug: 'a',
      title: 'A',
      tags: [war],
      publishedAt: new Date('2024-05-01'),
    });
    const sameRubricOnly = article({
      id: '3',
      slug: 'b',
      title: 'B',
      publishedAt: new Date('2024-05-02'),
    });
    const otherRubricSharedTag = article({
      id: '4',
      slug: 'c',
      title: 'C',
      rubric: culture,
      tags: [art],
      publishedAt: new Date('2024-05-03'),
    });
    const unrelated = article({
      id: '5',
      slug: 'd',
      title: 'D',
      rubric: culture,
      publishedAt: new Date('2024-05-04'),
    });

    const related = pickRelatedArticles(
      current,
      [current, sameRubricTag, sameRubricOnly, otherRubricSharedTag, unrelated],
      3
    );

    assert.deepEqual(
      related.map((a) => a.slug),
      ['a', 'b', 'c']
    );
  });

  it('returns empty when nothing overlaps', () => {
    const current = article({ id: '1', slug: 'current', title: 'Current' });
    const other = article({
      id: '2',
      slug: 'other',
      title: 'Other',
      rubric: culture,
    });
    assert.deepEqual(pickRelatedArticles(current, [other]), []);
  });
});

describe('orderHomeFeed', () => {
  it('moves featured article to the front', () => {
    const items = [
      article({ id: '1', slug: 'new', title: 'New', publishedAt: new Date('2024-06-02') }),
      article({
        id: '2',
        slug: 'lead',
        title: 'Lead',
        featured: true,
        publishedAt: new Date('2024-06-01'),
      }),
      article({ id: '3', slug: 'old', title: 'Old', publishedAt: new Date('2024-05-01') }),
    ];

    assert.deepEqual(
      orderHomeFeed(items).map((a) => a.slug),
      ['lead', 'new', 'old']
    );
  });

  it('keeps order when no featured flag', () => {
    const items = [
      article({ id: '1', slug: 'a', title: 'A' }),
      article({ id: '2', slug: 'b', title: 'B' }),
    ];
    assert.equal(orderHomeFeed(items)[0].slug, 'a');
  });
});
