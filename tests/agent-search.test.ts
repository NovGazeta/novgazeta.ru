import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAgentSearchUsageMarkdown,
  formatAgentSearchResultsMarkdown,
  parseAgentSearchQuery,
  scoreArticleForQuery,
} from '../src/lib/agentSearch.ts';
import type { Article } from '../src/lib/types.ts';

const author = { slug: 'ivan', name: 'Иван Иванов', language: 'ru' };
const rubric = { slug: 'gorod', name: 'Город', language: 'ru' };

function article(partial: Partial<Article> = {}): Article {
  return {
    id: '1',
    language: 'ru',
    slug: '2026/11/transport',
    title: 'Транспорт в городе',
    subtitle: 'Как меняется инфраструктура',
    contentHtml: '<p>Подробный текст про метро и автобусы.</p>',
    rawText: 'Подробный текст про метро и автобусы.',
    publishedAt: new Date('2026-11-01T00:00:00Z'),
    rubric,
    genre: 'статья',
    tags: [{ slug: 'transport', name: 'транспорт', language: 'ru' }],
    authors: [author],
    author,
    featured: false,
    breaking: false,
    ...partial,
  };
}

describe('agent search markdown', () => {
  it('builds a usage page when the query is empty', () => {
    const md = buildAgentSearchUsageMarkdown('https://news.example.org');
    assert.match(md, /# Search for Agents/);
    assert.match(md, /https:\/\/news\.example\.org\/\.well-known\/search/);
    assert.match(md, /curl --get/);
  });

  it('scores title matches higher than body-only matches', () => {
    const titled = article({ title: 'Вебхуки и подписи' });
    const bodyOnly = article({
      title: 'Другая тема',
      rawText: 'Здесь много про вебхуки и подписи в конце.',
      contentHtml: '<p>Здесь много про вебхуки и подписи в конце.</p>',
    });
    assert.ok(scoreArticleForQuery(titled, 'вебхуки') > scoreArticleForQuery(bodyOnly, 'вебхуки'));
  });

  it('does not throw when tags or authors are missing at runtime', () => {
    const sparse = article({
      tags: undefined as unknown as Article['tags'],
      authors: undefined as unknown as Article['authors'],
    });
    assert.doesNotThrow(() => scoreArticleForQuery(sparse, 'транспорт'));
    assert.ok(scoreArticleForQuery(sparse, 'транспорт') > 0);
  });

  it('formats ranked results like Cloudflare Search for Agents', () => {
    const md = formatAgentSearchResultsMarkdown(
      'транспорт',
      [{ article: article(), score: 0.95 }],
      'https://news.example.org'
    );
    assert.match(md, /^# Search results for: "транспорт"/m);
    assert.match(
      md,
      /## https:\/\/news\.example\.org\/articles\/2026\/11\/transport \(score: 0\.950\)/
    );
    assert.match(md, /# Транспорт в городе/);
    assert.match(md, /метро и автобусы/);
  });

  it('lists agent search hits newest-first when formatting multiple results', () => {
    const older = article({
      id: '2',
      slug: '2025/01/old',
      title: 'Старая Европа',
      publishedAt: new Date('2025-01-01T00:00:00Z'),
    });
    const newer = article({
      id: '3',
      slug: '2026/12/new',
      title: 'Новая Европа',
      publishedAt: new Date('2026-12-01T00:00:00Z'),
    });
    const md = formatAgentSearchResultsMarkdown(
      'Европа',
      [
        { article: newer, score: 0.5 },
        { article: older, score: 0.9 },
      ],
      'https://news.example.org'
    );
    const newerIdx = md.indexOf('/articles/2026/12/new');
    const olderIdx = md.indexOf('/articles/2025/01/old');
    assert.ok(newerIdx >= 0 && olderIdx >= 0);
    assert.ok(newerIdx < olderIdx);
  });

  it('returns No results found for an empty hit list', () => {
    assert.equal(formatAgentSearchResultsMarkdown('x', []), 'No results found.\n');
  });
});

describe('agent search query parsing', () => {
  it('reads q from GET search params', async () => {
    const url = new URL('https://example.org/.well-known/search?q=hello%20world');
    const req = new Request(url);
    const parsed = await parseAgentSearchQuery(req, url);
    assert.equal(parsed.query, 'hello world');
  });

  it('returns 400 when GET omits q (Cloudflare-compatible)', async () => {
    const url = new URL('https://example.org/.well-known/search');
    const req = new Request(url);
    const parsed = await parseAgentSearchQuery(req, url);
    assert.equal(parsed.status, 400);
    assert.equal(parsed.error, 'Missing query parameter: ?q=');
  });

  it('reads QUERY text/plain body', async () => {
    const url = new URL('https://example.org/.well-known/search');
    const req = new Request(url, {
      method: 'QUERY',
      headers: { 'Content-Type': 'text/plain' },
      body: '  How do webhooks work?  ',
    });
    const parsed = await parseAgentSearchQuery(req, url);
    assert.equal(parsed.query, 'How do webhooks work?');
  });

  it('reads QUERY JSON body', async () => {
    const url = new URL('https://example.org/.well-known/search');
    const req = new Request(url, {
      method: 'QUERY',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: 'signatures' }),
    });
    const parsed = await parseAgentSearchQuery(req, url);
    assert.equal(parsed.query, 'signatures');
  });
});
