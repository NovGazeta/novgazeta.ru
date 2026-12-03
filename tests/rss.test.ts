import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  absolutizeFeedHtml,
  buildFeedCategories,
  buildFeedContent,
  buildFeedDescription,
  guessImageMime,
  resolveFeedMediaUrl,
} from '../src/lib/rss.ts';
import type { Article, Author, Rubric } from '../src/lib/types.ts';

const author: Author = { slug: 'ivan', name: 'Иван Иванов', language: 'en' };
const rubric: Rubric = { slug: 'politics', name: 'Политика', language: 'en' };

function article(partial: Partial<Article> = {}): Article {
  return {
    id: '1',
    language: 'en',
    slug: 'test',
    title: 'Заголовок',
    subtitle: '',
    contentHtml: '<p>Полный текст статьи.</p>',
    publishedAt: new Date('2024-01-01'),
    rubric,
    genre: 'статья',
    tags: [{ slug: 'war', name: 'война', language: 'en' }],
    authors: [author],
    author,
    featured: false,
    breaking: false,
    ...partial,
  };
}

describe('rss helpers', () => {
  it('resolves media URLs against the site origin', () => {
    assert.equal(
      resolveFeedMediaUrl('/_assets/cover.jpg', 'https://news.example.org'),
      'https://news.example.org/_assets/cover.jpg'
    );
    assert.equal(
      resolveFeedMediaUrl('https://cdn.example.org/a.webp', 'https://news.example.org'),
      'https://cdn.example.org/a.webp'
    );
  });

  it('builds description from subtitle or excerpt', () => {
    assert.equal(buildFeedDescription(article({ subtitle: 'Краткий лид' })), 'Краткий лид');
    assert.match(
      buildFeedDescription(article({ subtitle: '', rawText: 'Длинный текст '.repeat(40) })),
      /…$/
    );
  });

  it('builds plain-text content without HTML markup', () => {
    const text = buildFeedContent(
      article({
        subtitle: 'Лид',
        coverImage: '/_assets/c.jpg',
        contentHtml: '<p>Текст <a href="/about">о нас</a></p>',
      }),
      'https://news.example.org'
    );

    assert.equal(text, 'Лид\n\nТекст о нас');
    assert.doesNotMatch(text, /<[^>]+>/);
  });

  it('prefers rawText for plain feed body', () => {
    const text = buildFeedContent(
      article({
        subtitle: 'Лид',
        rawText: 'Лид\n\nАбзац из сырого текста.',
        contentHtml: '<p>HTML не должен попасть</p>',
      })
    );
    assert.equal(text, 'Лид\n\nАбзац из сырого текста.');
  });

  it('preserves paragraph breaks in rawText feed body', () => {
    const text = buildFeedContent(
      article({
        subtitle: 'Лид',
        rawText: 'Лид\n\nПервый абзац.\n\nВторой абзац.',
        contentHtml: '<p>HTML</p>',
      })
    );
    assert.equal(text, 'Лид\n\nПервый абзац.\n\nВторой абзац.');
  });

  it('collects rubric and tags as categories', () => {
    assert.deepEqual(buildFeedCategories(article()), ['Политика', 'война']);
  });

  it('guesses image mime types', () => {
    assert.equal(guessImageMime('https://x/a.webp'), 'image/webp');
    assert.equal(guessImageMime('https://x/a.JPG'), 'image/jpeg');
  });

  it('absolutizes relative html attributes', () => {
    assert.equal(
      absolutizeFeedHtml('<img src="/a.jpg" />', 'https://news.example.org'),
      '<img src="https://news.example.org/a.jpg" />'
    );
  });
});
