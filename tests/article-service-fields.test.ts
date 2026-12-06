import { describe, expect, it } from 'vitest';
import {
  buildSearchMeta,
  publicationCalendarFromDate,
  readingMinutesFromPlainText,
} from '../src/lib/articleServiceFields';

describe('publicationCalendarFromDate', () => {
  it('builds year/month/ym in UTC', () => {
    expect(publicationCalendarFromDate('2023-08-29T09:32:00.000Z')).toEqual({
      year: 2023,
      month: 8,
      ym: 202308,
    });
  });
});

describe('buildSearchMeta', () => {
  it('joins rubric authors tags and dedupes', () => {
    expect(
      buildSearchMeta({
        rubricName: 'Политика',
        genre: 'Сюжеты',
        authorNames: ['Иван', 'Иван'],
        tagNames: ['Политика', 'суд'],
      })
    ).toBe('Политика Сюжеты Иван суд');
  });
});

describe('readingMinutesFromPlainText', () => {
  it('estimates at least one minute', () => {
    expect(readingMinutesFromPlainText('слово '.repeat(50))).toBeGreaterThanOrEqual(1);
  });
});
