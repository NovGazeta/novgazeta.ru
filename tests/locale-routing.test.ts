import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  resolveLocaleRouting,
  shouldSkipLocaleRouting,
  stripKnownLocalePrefix,
  stripTrailingSlash,
} from '../src/lib/localeRouting.ts';

describe('localeRouting (single-locale preset)', () => {
  it('skips static assets and site metadata', () => {
    assert.equal(shouldSkipLocaleRouting('/robots.txt'), true);
    assert.equal(shouldSkipLocaleRouting('/sitemap.xml'), true);
    assert.equal(shouldSkipLocaleRouting('/sitemap.xml/'), true);
    assert.equal(shouldSkipLocaleRouting('/rss.xml'), true);
    assert.equal(shouldSkipLocaleRouting('/llms.txt'), true);
    assert.equal(shouldSkipLocaleRouting('/404'), true);
    assert.equal(shouldSkipLocaleRouting('/i18n-runtime.js'), true);
    assert.equal(shouldSkipLocaleRouting('/_astro/foo.js'), true);
    assert.equal(shouldSkipLocaleRouting('/archive'), false);
  });

  it('redirects trailing slashes on file-like / passthrough paths', () => {
    assert.equal(stripTrailingSlash('/sitemap.xml/'), '/sitemap.xml');
    assert.deepEqual(resolveLocaleRouting('/sitemap.xml/'), {
      type: 'redirect',
      location: '/sitemap.xml',
    });
    assert.deepEqual(resolveLocaleRouting('/rss.xml/', '?x=1'), {
      type: 'redirect',
      location: '/rss.xml?x=1',
    });
    assert.equal(resolveLocaleRouting('/sitemap.xml'), null);
  });

  it('rewrites bare public paths to the sole locale', () => {
    assert.deepEqual(resolveLocaleRouting('/'), { type: 'rewrite', location: '/ru' });
    assert.deepEqual(resolveLocaleRouting('/archive'), {
      type: 'rewrite',
      location: '/ru/archive',
    });
    assert.deepEqual(resolveLocaleRouting('/search', '?q=1'), {
      type: 'rewrite',
      location: '/ru/search?q=1',
    });
    // Served by pages/rss.xml.ts — must not be middleware-rewritten
    assert.equal(resolveLocaleRouting('/rss.xml'), null);
    // Custom error page must stay at /404 (Astro.rewrite('/404') from pages)
    assert.equal(resolveLocaleRouting('/404'), null);
    // Unknown paths still rewrite so they don't match [locale]=segment as home
    assert.deepEqual(resolveLocaleRouting('/no-such-page-xyz'), {
      type: 'rewrite',
      location: '/ru/no-such-page-xyz',
    });
  });

  it('redirects default-locale prefixed paths to the public bare URL', () => {
    assert.deepEqual(resolveLocaleRouting('/ru'), { type: 'redirect', location: '/' });
    assert.deepEqual(resolveLocaleRouting('/ru/archive'), {
      type: 'redirect',
      location: '/archive',
    });
    assert.deepEqual(resolveLocaleRouting('/ru/articles/post-1', '?x=1'), {
      type: 'redirect',
      location: '/articles/post-1?x=1',
    });
  });

  it('redirects legacy non-default locale prefixes instead of nesting under the sole locale', () => {
    assert.equal(stripKnownLocalePrefix('/en/archive'), '/archive');
    assert.equal(stripKnownLocalePrefix('/archive'), null);
    assert.deepEqual(resolveLocaleRouting('/en'), { type: 'redirect', location: '/' });
    assert.deepEqual(resolveLocaleRouting('/en/archive'), {
      type: 'redirect',
      location: '/archive',
    });
    assert.deepEqual(resolveLocaleRouting('/en/articles/post-1', '?x=1'), {
      type: 'redirect',
      location: '/articles/post-1?x=1',
    });
    // Must not become /ru/en/archive
    assert.notDeepEqual(resolveLocaleRouting('/en/archive'), {
      type: 'rewrite',
      location: '/ru/en/archive',
    });
  });
});
