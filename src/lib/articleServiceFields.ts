/** Keep this module free of `@/` imports so migrate scripts can use it via tsx. */
const WORDS_PER_MINUTE = 200;

/** UTC calendar parts denormalized onto `articles` for archive/filter indexes. */
export type PublicationCalendar = {
  year: number;
  /** 1–12 */
  month: number;
  /** YYYYMM, e.g. 202308 */
  ym: number;
};

export function publicationCalendarFromDate(dateInput: Date | string): PublicationCalendar {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime()) || date.getTime() <= 0) {
    return { year: 0, month: 0, ym: 0 };
  }
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  if (!Number.isFinite(year) || year <= 0 || month < 1 || month > 12) {
    return { year: 0, month: 0, ym: 0 };
  }
  return { year, month, ym: year * 100 + month };
}

/** Rubric + authors + tags (+ genre) baked into FTS without JOIN at query time. */
export function buildSearchMeta(input: {
  rubricName?: string | null;
  genre?: string | null;
  authorNames?: Array<string | null | undefined>;
  tagNames?: Array<string | null | undefined>;
}): string {
  const parts = [
    String(input.rubricName ?? '').trim(),
    String(input.genre ?? '').trim(),
    ...(input.authorNames ?? []).map((n) => String(n ?? '').trim()),
    ...(input.tagNames ?? []).map((n) => String(n ?? '').trim()),
  ].filter(Boolean);
  // Dedupe while preserving order (same name as rubric and tag, etc.).
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(part);
  }
  return unique.join(' ').replace(/\s+/g, ' ').trim();
}

export function readingMinutesFromPlainText(plainText: string): number {
  const text = String(plainText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return 1;
  const wordCount = text.split(' ').filter(Boolean).length;
  if (wordCount <= 0) return 1;
  return Math.max(1, Math.round(wordCount / WORDS_PER_MINUTE));
}
