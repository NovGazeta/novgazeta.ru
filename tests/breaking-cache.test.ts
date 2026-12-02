import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BREAKING_CACHE_TTL_MS, clearBreakingCache } from '../src/lib/breakingCache.ts';
import {
  BREAKING_BANNER_CACHE_SECONDS,
  HTML_CDN_CACHE_CONTROL,
  HTML_CDN_CACHE_CONTROL_SHORT,
  HTML_CDN_S_MAXAGE_SECONDS,
  HTML_CDN_S_MAXAGE_SHORT_SECONDS,
} from '../src/lib/cacheHeaders.ts';

describe('breaking + HTML CDN cache alignment', () => {
  it('keeps banner TTL at the shortest HTML CDN s-maxage', () => {
    const longMatch = HTML_CDN_CACHE_CONTROL.match(/s-maxage=(\d+)/);
    const shortMatch = HTML_CDN_CACHE_CONTROL_SHORT.match(/s-maxage=(\d+)/);
    assert.ok(longMatch);
    assert.ok(shortMatch);
    assert.equal(Number(longMatch[1]), HTML_CDN_S_MAXAGE_SECONDS);
    assert.equal(Number(shortMatch[1]), HTML_CDN_S_MAXAGE_SHORT_SECONDS);
    assert.equal(
      BREAKING_BANNER_CACHE_SECONDS,
      Math.min(HTML_CDN_S_MAXAGE_SECONDS, HTML_CDN_S_MAXAGE_SHORT_SECONDS)
    );
    assert.equal(BREAKING_CACHE_TTL_MS, BREAKING_BANNER_CACHE_SECONDS * 1000);
    assert.equal(BREAKING_CACHE_TTL_MS, 30_000);
  });

  it('can clear the in-process breaking cache', () => {
    clearBreakingCache();
    assert.equal(BREAKING_CACHE_TTL_MS, 30_000);
  });
});
