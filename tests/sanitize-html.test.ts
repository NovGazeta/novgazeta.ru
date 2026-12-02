import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeArticleHtml } from '../src/lib/sanitizeHtml';

describe('sanitizeArticleHtml', () => {
  it('удаляет script и обработчики событий', () => {
    const dirty =
      '<p>Текст</p><script>alert(1)</script><img src="https://cdn.example.com/a.jpg" onerror="alert(1)" alt="x" />';
    const clean = sanitizeArticleHtml(dirty);

    assert.match(clean, /<p>Текст<\/p>/);
    assert.doesNotMatch(clean, /<script/i);
    assert.doesNotMatch(clean, /onerror/i);
    assert.match(clean, /src="https:\/\/cdn\.example\.com\/a\.jpg"/);
  });

  it('сохраняет figure/figcaption и безопасные ссылки', () => {
    const html =
      '<figure><img src="https://cdn.example.com/x.webp" alt="Обложка" loading="lazy" /><figcaption>Подпись</figcaption></figure><p><a href="https://example.org">Источник</a></p>';
    const clean = sanitizeArticleHtml(html);

    assert.match(clean, /<figure>/);
    assert.match(clean, /<figcaption>Подпись<\/figcaption>/);
    assert.match(clean, /href="https:\/\/example\.org"/);
    assert.match(clean, /rel="noopener noreferrer"/);
  });

  it('добавляет loading=lazy и пустой alt у img без атрибутов', () => {
    const clean = sanitizeArticleHtml('<img src="https://cdn.example.com/x.webp">');
    assert.match(clean, /loading="lazy"/);
    assert.match(clean, /decoding="async"/);
    assert.match(clean, /alt=""/);
  });

  it('блокирует javascript: в href', () => {
    const clean = sanitizeArticleHtml('<a href="javascript:alert(1)">x</a>');
    assert.doesNotMatch(clean, /javascript:/i);
  });
});
