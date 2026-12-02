import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendVaryAccept,
  isNegotiableDocumentPath,
  preferredNegotiableType,
  splitPrefixedPath,
} from '../src/lib/acceptNegotiation.ts';

describe('preferredNegotiableType', () => {
  it('defaults to HTML when Accept is missing', () => {
    assert.equal(preferredNegotiableType(null), 'text/html');
    assert.equal(preferredNegotiableType(''), 'text/html');
  });

  it('prefers markdown when listed first at equal q (agent clients)', () => {
    assert.equal(
      preferredNegotiableType('text/markdown, text/html, */*'),
      'text/markdown'
    );
  });

  it('honors higher q for HTML', () => {
    assert.equal(
      preferredNegotiableType('text/markdown;q=0.8, text/html;q=1'),
      'text/html'
    );
  });

  it('returns null when HTML and markdown are rejected', () => {
    assert.equal(preferredNegotiableType('text/html;q=0, text/markdown;q=0, */*;q=0'), null);
  });

  it('lets a named type beat a wildcard on equal q', () => {
    assert.equal(preferredNegotiableType('*/* , text/markdown'), 'text/markdown');
  });
});

describe('appendVaryAccept', () => {
  it('adds or merges Accept into Vary', () => {
    const a = new Headers();
    appendVaryAccept(a);
    assert.equal(a.get('Vary'), 'Accept');

    const b = new Headers({ Vary: 'Accept-Encoding' });
    appendVaryAccept(b);
    assert.equal(b.get('Vary'), 'Accept-Encoding, Accept');

    const c = new Headers({ Vary: 'Accept' });
    appendVaryAccept(c);
    assert.equal(c.get('Vary'), 'Accept');
  });
});

describe('isNegotiableDocumentPath', () => {
  it('allows document paths and skips assets / feeds', () => {
    assert.equal(isNegotiableDocumentPath('/'), true);
    assert.equal(isNegotiableDocumentPath('/articles/x'), true);
    assert.equal(isNegotiableDocumentPath('/rss.xml'), false);
    assert.equal(isNegotiableDocumentPath('/llms.txt'), false);
    assert.equal(isNegotiableDocumentPath('/.well-known/search'), false);
    assert.equal(isNegotiableDocumentPath('/_astro/foo.js'), false);
  });
});

describe('splitPrefixedPath', () => {
  it('splits a locale-prefixed internal path', () => {
    const isLocale = (code: string) => code === 'ru' || code === 'en';
    assert.deepEqual(splitPrefixedPath('/ru/articles/2026/03/a', isLocale, 'ru'), {
      locale: 'ru',
      rest: '/articles/2026/03/a',
    });
    assert.deepEqual(splitPrefixedPath('/ru', isLocale, 'ru'), {
      locale: 'ru',
      rest: '/',
    });
  });
});
