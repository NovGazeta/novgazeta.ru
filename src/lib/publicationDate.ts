/**
 * Publication dates for articles whose slug embeds YYYY/MM/DD
 * (e.g. `2023/08/29/liuboi-chelovek-brat-moi`).
 *
 * Frontmatter `date` can be an import/edit stamp; when it drifts more than a
 * couple of days from the path date, trust the slug.
 */

const SLUG_YMD_RE = /^(\d{4})\/(\d{2})\/(\d{2})(?:\/|$)/;

/** Calendar day distance in UTC (absolute). */
export function utcCalendarDayDiff(a: Date, b: Date): number {
  const aDay = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const bDay = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.abs(Math.round((aDay - bDay) / 86_400_000));
}

/** Parse leading `YYYY/MM/DD` from an article slug. */
export function parseSlugPublicationDate(slug: string): Date | null {
  const match = SLUG_YMD_RE.exec(slug.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/**
 * Prefer frontmatter when it agrees with the slug path (±2 days, timezone slack).
 * Otherwise rebuild from the slug calendar day, keeping the frontmatter clock.
 */
export function resolvePublishedAt(
  slug: string,
  frontmatterRaw: string | Date | null | undefined,
  options?: { maxDayDrift?: number }
): Date {
  const maxDayDrift = options?.maxDayDrift ?? 2;
  const fromSlug = parseSlugPublicationDate(slug);
  const fromFrontmatter =
    frontmatterRaw != null && String(frontmatterRaw).trim() !== ''
      ? new Date(String(frontmatterRaw))
      : null;
  const frontmatterOk =
    fromFrontmatter != null &&
    !Number.isNaN(fromFrontmatter.getTime()) &&
    fromFrontmatter.getTime() > 0;

  if (!fromSlug) {
    return frontmatterOk ? fromFrontmatter! : new Date(0);
  }

  if (!frontmatterOk) {
    return fromSlug;
  }

  if (utcCalendarDayDiff(fromSlug, fromFrontmatter!) <= maxDayDrift) {
    return fromFrontmatter!;
  }

  // Keep time-of-day from frontmatter; replace the calendar day with the slug.
  return new Date(
    Date.UTC(
      fromSlug.getUTCFullYear(),
      fromSlug.getUTCMonth(),
      fromSlug.getUTCDate(),
      fromFrontmatter!.getUTCHours(),
      fromFrontmatter!.getUTCMinutes(),
      fromFrontmatter!.getUTCSeconds(),
      fromFrontmatter!.getUTCMilliseconds()
    )
  );
}
