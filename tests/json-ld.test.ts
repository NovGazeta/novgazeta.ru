import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildHomeJsonLd } from '../src/lib/jsonLd.ts';

describe('buildHomeJsonLd', () => {
  it('emits Organization + WebSite graph with SearchAction', () => {
    const json = buildHomeJsonLd({
      siteUrl: 'https://astro-newspaper.vercel.app',
      siteName: 'Вестник Astro',
      description: 'Независимое издание',
      inLanguage: 'ru-RU',
      logoUrl: 'https://astro-newspaper.vercel.app/android-chrome-512x512.png',
      homeUrl: 'https://astro-newspaper.vercel.app/',
      searchUrlTemplate: 'https://astro-newspaper.vercel.app/search/{search_term_string}',
      email: 'desk@example.org',
      sameAs: ['https://t.me/example'],
    });

    assert.equal(json['@context'], 'https://schema.org');
    const graph = json['@graph'] as Array<Record<string, unknown>>;
    assert.equal(graph.length, 2);

    const org = graph[0];
    assert.equal(org['@type'], 'NewsMediaOrganization');
    assert.equal(org.name, 'Вестник Astro');
    assert.deepEqual(org.contactPoint, {
      '@type': 'ContactPoint',
      contactType: 'editorial',
      email: 'desk@example.org',
    });
    assert.deepEqual(org.sameAs, ['https://t.me/example']);

    const site = graph[1];
    assert.equal(site['@type'], 'WebSite');
    const action = site.potentialAction as Record<string, unknown>;
    assert.equal(action['@type'], 'SearchAction');
    const target = action.target as Record<string, unknown>;
    assert.match(String(target.urlTemplate), /\{search_term_string\}/);
  });

  it('omits contactPoint and sameAs when empty', () => {
    const json = buildHomeJsonLd({
      siteUrl: 'https://example.com/',
      siteName: 'Example',
      description: 'News',
      inLanguage: 'en-US',
      logoUrl: 'https://example.com/logo.png',
      homeUrl: 'https://example.com/',
      searchUrlTemplate: 'https://example.com/search/{search_term_string}',
    });
    const org = (json['@graph'] as Array<Record<string, unknown>>)[0];
    assert.equal(org.contactPoint, undefined);
    assert.equal(org.sameAs, undefined);
  });
});
