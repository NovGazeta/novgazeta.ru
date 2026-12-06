import { describe, expect, it } from 'vitest';
import {
  parseSlugPublicationDate,
  resolvePublishedAt,
  utcCalendarDayDiff,
} from '../src/lib/publicationDate';

describe('parseSlugPublicationDate', () => {
  it('reads YYYY/MM/DD from slug', () => {
    const d = parseSlugPublicationDate('2023/08/29/liuboi-chelovek-brat-moi');
    expect(d?.toISOString()).toBe('2023-08-29T00:00:00.000Z');
  });

  it('returns null without a date path', () => {
    expect(parseSlugPublicationDate('hello-world')).toBeNull();
  });
});

describe('resolvePublishedAt', () => {
  it('keeps frontmatter when within timezone slack', () => {
    const resolved = resolvePublishedAt(
      '2006/01/01/special-issue',
      '2005-12-31T21:00:00.000Z'
    );
    expect(resolved.toISOString()).toBe('2005-12-31T21:00:00.000Z');
  });

  it('rebuilds from slug when frontmatter is an import stamp', () => {
    const resolved = resolvePublishedAt(
      '2023/08/29/liuboi-chelovek-brat-moi',
      '2025-09-08T09:32:00.000Z'
    );
    expect(resolved.toISOString()).toBe('2023-08-29T09:32:00.000Z');
  });

  it('uses slug when frontmatter is missing', () => {
    const resolved = resolvePublishedAt('2023/04/10/data-smerti', null);
    expect(resolved.toISOString()).toBe('2023-04-10T00:00:00.000Z');
  });
});

describe('utcCalendarDayDiff', () => {
  it('counts whole UTC days', () => {
    expect(
      utcCalendarDayDiff(
        new Date('2023-08-29T09:00:00.000Z'),
        new Date('2025-09-08T09:00:00.000Z')
      )
    ).toBeGreaterThan(700);
  });
});
