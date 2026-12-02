import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  localeFromAcceptLanguage,
  localizedHref,
  parseLocaleParam,
  renderStaticRichText,
} from '../src/lib/localizedPages.ts';

describe('localizedPages', () => {
  it('builds prefixless hrefs for the single-locale preset', () => {
    assert.equal(localizedHref('ru', 'about'), '/about');
    assert.equal(localizedHref('ru', 'support'), '/support');
  });

  it('parses locale route params', () => {
    assert.equal(parseLocaleParam('ru'), 'ru');
    assert.equal(parseLocaleParam('en'), null);
    assert.equal(parseLocaleParam('de'), null);
  });

  it('resolves Accept-Language to a configured locale', () => {
    assert.equal(localeFromAcceptLanguage('ru-RU,ru;q=0.9,en;q=0.8'), 'ru');
    assert.equal(localeFromAcceptLanguage('de-DE,en-US;q=0.8'), 'ru');
    assert.equal(localeFromAcceptLanguage(null), 'ru');
  });

  it('renders rich text markers with localized section links', () => {
    const html = renderStaticRichText(
      'See {about}about{/about}, {support}support{/support}, {authors}authors{/authors}, {archive}archive{/archive}, {saved}saved{/saved}, {rubrics}rubrics{/rubrics}.',
      {
        locale: 'ru',
        siteName: 'Demo',
        telegramUrl: '',
        donateUrl: '',
        newsletterUrl: '',
        editorialEmail: '',
      }
    );
    assert.match(html, /href="\/about"/);
    assert.match(html, /href="\/support"/);
    assert.match(html, /href="\/authors"/);
    assert.match(html, /href="\/archive"/);
    assert.match(html, /href="\/saved"/);
    assert.match(html, /href="\/rubrics"/);
  });
});
