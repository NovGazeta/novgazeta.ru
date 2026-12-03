import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatLlmsTxt } from '../src/lib/llmsTxtFormat.ts';

describe('formatLlmsTxt', () => {
  it('follows llms.txt v2.1 shape: H1, summary, Base URL, when-to-use, link sections', () => {
    const body = formatLlmsTxt({
      siteName: 'Вестник Astro',
      description: 'Независимое издание',
      footerTagline:
        'Независимое издание: аналитика, репортажи, архив номеров и авторские колонки.',
      siteUrl: 'https://astro-newspaper.vercel.app',
      locale: 'ru',
      multilingual: false,
      mainPages: [{ title: 'Home', path: '/', note: 'Latest articles feed' }],
      discovery: [
        {
          title: 'Search for Agents',
          path: '/.well-known/search',
          note: 'GET `?q=` — Markdown passages',
        },
        { title: 'RSS feed', path: '/rss.xml', note: 'Latest articles as RSS 2.0' },
      ],
      articles: [
        {
          title: 'Трамвай возвращается',
          path: '/articles/2026/03/vozrozhdenie-tramvaya',
          note: 'Город',
        },
      ],
    });

    assert.match(body, /^# Вестник Astro/m);
    assert.match(
      body,
      /^> Независимое издание\. Независимое издание: аналитика, репортажи, архив номеров и авторские колонки\./m
    );
    assert.doesNotMatch(body, /Independent online newspaper/);
    assert.match(body, /^Base URL: https:\/\/astro-newspaper\.vercel\.app\//m);
    assert.match(body, /### When to use this site/);
    assert.match(body, /## Main pages/);
    assert.match(body, /## Discovery feeds/);
    assert.match(body, /## Recent articles/);
    assert.match(body, /- \[Search for Agents\]\(\.well-known\/search\)/);
    assert.match(body, /- \[RSS feed\]\(rss\.xml\)/);
    assert.doesNotMatch(body, /^## Optional$/m);
  });
});
