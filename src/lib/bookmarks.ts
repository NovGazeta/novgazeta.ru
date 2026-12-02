export interface BookmarkItem {
  slug: string;
  title: string;
  subtitle?: string;
  href: string;
  rubricName?: string;
  savedAt: number;
}

export const BOOKMARKS_STORAGE_KEY = 'astronews-bookmarks-v1';

interface BookmarksPayload {
  version: 1;
  items: BookmarkItem[];
}

function isBookmarkItem(value: unknown): value is BookmarkItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as BookmarkItem;
  return (
    typeof item.slug === 'string' &&
    typeof item.title === 'string' &&
    typeof item.href === 'string' &&
    typeof item.savedAt === 'number'
  );
}

/** Prefer href (language-aware path); fall back to slug for matching legacy keys. */
export function bookmarkKey(item: Pick<BookmarkItem, 'href' | 'slug'>): string {
  return item.href || item.slug;
}

export function parseBookmarks(raw: string | null): BookmarkItem[] {
  if (!raw) return [];

  try {
    const data = JSON.parse(raw) as BookmarksPayload | BookmarkItem[];
    const items = Array.isArray(data) ? data : data.items;
    if (!Array.isArray(items)) return [];
    return items.filter(isBookmarkItem);
  } catch {
    return [];
  }
}

export function serializeBookmarks(items: BookmarkItem[]): string {
  const payload: BookmarksPayload = { version: 1, items };
  return JSON.stringify(payload);
}

export function readBookmarksFromStorage(storage: Pick<Storage, 'getItem'>): BookmarkItem[] {
  return parseBookmarks(storage.getItem(BOOKMARKS_STORAGE_KEY));
}

export function writeBookmarksToStorage(
  storage: Pick<Storage, 'setItem'>,
  items: BookmarkItem[]
): void {
  storage.setItem(BOOKMARKS_STORAGE_KEY, serializeBookmarks(items));
}

export function hasBookmark(items: BookmarkItem[], key: string): boolean {
  return items.some((item) => bookmarkKey(item) === key || item.slug === key);
}

export function upsertBookmark(items: BookmarkItem[], item: BookmarkItem): BookmarkItem[] {
  const key = bookmarkKey(item);
  const without = items.filter((entry) => bookmarkKey(entry) !== key);
  return [item, ...without];
}

export function removeBookmark(items: BookmarkItem[], key: string): BookmarkItem[] {
  return items.filter((item) => bookmarkKey(item) !== key && item.slug !== key);
}

export function toggleBookmark(
  items: BookmarkItem[],
  item: BookmarkItem
): { items: BookmarkItem[]; saved: boolean } {
  const key = bookmarkKey(item);
  if (items.some((entry) => bookmarkKey(entry) === key)) {
    return { items: items.filter((entry) => bookmarkKey(entry) !== key), saved: false };
  }
  return { items: upsertBookmark(items, item), saved: true };
}
