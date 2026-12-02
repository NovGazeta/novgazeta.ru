import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOOKMARKS_STORAGE_KEY,
  hasBookmark,
  parseBookmarks,
  readBookmarksFromStorage,
  serializeBookmarks,
  toggleBookmark,
  writeBookmarksToStorage,
} from '../src/lib/bookmarks.ts';

const sample = {
  slug: 'hello',
  title: 'Hello',
  href: '/en/articles/hello',
  savedAt: 1,
};

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

describe('bookmarks', () => {
  it('round-trips storage payload', () => {
    const raw = serializeBookmarks([sample]);
    assert.deepEqual(parseBookmarks(raw), [sample]);
  });

  it('toggles save and remove', () => {
    const saved = toggleBookmark([], sample);
    assert.equal(saved.saved, true);
    assert.equal(hasBookmark(saved.items, sample.href), true);
    assert.equal(hasBookmark(saved.items, 'hello'), true);

    const removed = toggleBookmark(saved.items, sample);
    assert.equal(removed.saved, false);
    assert.equal(removed.items.length, 0);
  });

  it('tolerates corrupt storage', () => {
    assert.deepEqual(parseBookmarks('{not-json'), []);
  });

  it('reads and writes the current storage key', () => {
    const storage = createMemoryStorage();
    writeBookmarksToStorage(storage, [sample]);
    assert.equal(storage.getItem(BOOKMARKS_STORAGE_KEY), serializeBookmarks([sample]));
    assert.deepEqual(readBookmarksFromStorage(storage), [sample]);
  });
});
