import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isLiveEmail, isLivePublicUrl } from '../src/lib/liveUrl.ts';
import {
  articleHref,
  homeHref,
  localeHref,
  rewriteLocalePath,
  searchHref,
  toPublicPathname,
} from '../src/lib/localePaths.ts';
import { isMultilingual, usesLocalePrefix } from '../src/lib/i18n.ts';

describe('isLivePublicUrl', () => {
  it('accepts real https URLs', () => {
    assert.equal(isLivePublicUrl('https://t.me/novaya_gazeta'), true);
    assert.equal(isLivePublicUrl('https://boosty.to/edition/donate'), true);
  });

  it('rejects empty and placeholders', () => {
    assert.equal(isLivePublicUrl(''), false);
    assert.equal(isLivePublicUrl('https://example.com/donate'), false);
    assert.equal(isLivePublicUrl('https://media.yourdomain.com'), false);
    assert.equal(isLivePublicUrl('https://t.me/example_channel'), false);
    assert.equal(isLivePublicUrl('https://t.me/your_channel'), false);
    assert.equal(isLivePublicUrl('https://boosty.to/your_edition'), false);
    assert.equal(isLivePublicUrl('https://buttondown.com/your_edition'), false);
    assert.equal(isLivePublicUrl('not a url'), false);
  });
});

describe('isLiveEmail', () => {
  it('accepts real editorial mail', () => {
    assert.equal(isLiveEmail('desk@novayagazeta.ru'), true);
  });

  it('rejects example placeholders', () => {
    assert.equal(isLiveEmail('editorial@example.com'), false);
    assert.equal(isLiveEmail('desk@your-edition.org'), false);
    assert.equal(isLiveEmail(''), false);
  });
});

describe('locale content hrefs (active preset)', () => {
  it('omits locale prefix when a single locale is configured', () => {
    assert.equal(usesLocalePrefix(), false);
    assert.equal(isMultilingual(), false);
    assert.equal(homeHref('ru'), '/');
    assert.equal(homeHref('ru', 2), '/page/2');
    assert.equal(searchHref('ru'), '/search');
    assert.equal(
      searchHref('ru', 'транспорт'),
      '/search/%D1%82%D1%80%D0%B0%D0%BD%D1%81%D0%BF%D0%BE%D1%80%D1%82'
    );
    assert.equal(searchHref('ru', 'hello', 3), '/search/hello/3');
    assert.equal(localeHref('ru', 'archive'), '/archive');
    assert.equal(localeHref('ru', 'archive', 2024), '/archive/2024');
    assert.equal(articleHref({ language: 'ru', slug: 'post-1' }), '/articles/post-1');
  });

  it('strips the sole locale from internal pathnames for public URLs', () => {
    assert.equal(toPublicPathname('/ru'), '/');
    assert.equal(toPublicPathname('/ru/archive'), '/archive');
    assert.equal(toPublicPathname('/archive'), '/archive');
  });

  it('rewriteLocalePath stays prefixless in monolingual mode', () => {
    assert.equal(rewriteLocalePath('/about', 'ru'), '/about');
    assert.equal(rewriteLocalePath('/ru/about', 'ru'), '/about');
    assert.equal(rewriteLocalePath('/', 'ru'), '/');
  });
});
