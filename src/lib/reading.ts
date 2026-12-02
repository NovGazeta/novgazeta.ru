import { formatUiPlural, type LocaleCode } from '@/lib/i18n';
import { toSlug } from '@/lib/translit';

export interface TocHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

const WORDS_PER_MINUTE = 200;
const TOC_MIN_HEADINGS = 2;

export function stripHtmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&[a-z0-9#]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(textOrHtml: string): number {
  const text = stripHtmlToText(textOrHtml);
  if (!text) return 0;
  return text.split(' ').filter(Boolean).length;
}

export function estimateReadingMinutes(
  wordCount: number,
  wordsPerMinute = WORDS_PER_MINUTE
): number {
  if (wordCount <= 0) return 1;
  return Math.max(1, Math.round(wordCount / wordsPerMinute));
}

/** Locale-aware reading-time label (`reading.minutes.*` UI keys). */
export function formatReadingTime(locale: LocaleCode, minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  return formatUiPlural(locale, 'reading.minutes', m);
}

/** @deprecated Prefer `formatReadingTime(locale, minutes)`. */
export function formatReadingTimeRu(minutes: number): string {
  return formatReadingTime('ru', minutes);
}

function uniqueHeadingId(base: string, used: Set<string>): string {
  const id = base || 'section';
  if (!used.has(id)) {
    used.add(id);
    return id;
  }

  let n = 2;
  while (used.has(`${id}-${n}`)) n += 1;
  const unique = `${id}-${n}`;
  used.add(unique);
  return unique;
}

/** Compare titles ignoring quote style, dashes, and casing. */
export function normalizeComparableText(value: string | null | undefined): string {
  return stripHtmlToText(value)
    .replace(/[«»„“”"'′`]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Drop a leading h1/h2 that repeats the page title (common in migrated markdown),
 * and an immediately following italic/paragraph lead that repeats the subtitle.
 */
export function stripDuplicateLeadContent(
  html: string,
  title: string,
  subtitle?: string | null
): string {
  let result = (html || '').replace(/^\uFEFF/, '').trimStart();
  const titleNorm = normalizeComparableText(title);
  if (!titleNorm) return result;

  const headingMatch = result.match(/^<h([12])(\s[^>]*)?>([\s\S]*?)<\/h\1>/i);
  if (headingMatch) {
    const headingNorm = normalizeComparableText(headingMatch[3]);
    if (headingNorm === titleNorm) {
      result = result.slice(headingMatch[0].length).trimStart();
    }
  }

  const subtitleNorm = normalizeComparableText(subtitle ?? '');
  if (subtitleNorm) {
    const leadPatterns = [
      /^<(p|div)(\s[^>]*)?>\s*<(em|i)(\s[^>]*)?>([\s\S]*?)<\/\3>\s*<\/\1>/i,
      /^<(em|i)(\s[^>]*)?>([\s\S]*?)<\/\1>/i,
      /^<(p|div)(\s[^>]*)?>([\s\S]*?)<\/\1>/i,
    ];

    for (const pattern of leadPatterns) {
      const leadMatch = result.match(pattern);
      if (!leadMatch) continue;
      const leadText = leadMatch[leadMatch.length - 1];
      if (normalizeComparableText(leadText) !== subtitleNorm) continue;
      result = result.slice(leadMatch[0].length).trimStart();
      break;
    }
  }

  return result;
}

/**
 * Inject stable ids into h2/h3 and return a TOC list.
 * Only h2/h3 are used — typical longform outline depth.
 */
export function enhanceArticleHtml(html: string): {
  html: string;
  headings: TocHeading[];
  wordCount: number;
  readingMinutes: number;
} {
  const usedIds = new Set<string>();
  const headings: TocHeading[] = [];

  const enhanced = html.replace(
    /<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/gi,
    (_match, levelRaw: string, attrs: string | undefined, inner: string) => {
      const level = Number(levelRaw) as 2 | 3;
      // Optional group 2 is undefined when the heading has no attributes.
      const safeAttrs = attrs ?? '';
      const text = stripHtmlToText(inner);
      if (!text) {
        return `<h${level}${safeAttrs}>${inner}</h${level}>`;
      }

      const id = uniqueHeadingId(toSlug(text), usedIds);
      headings.push({ id, text, level });

      let nextAttrs = safeAttrs;
      if (/\sid\s*=/i.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/\sid\s*=\s*(["'])[^"']*\1/i, ` id="${id}"`);
      } else {
        nextAttrs = `${nextAttrs} id="${id}"`;
      }

      return `<h${level}${nextAttrs}>${inner}</h${level}>`;
    }
  );

  const wordCount = countWords(html);
  return {
    html: enhanced,
    headings,
    wordCount,
    readingMinutes: estimateReadingMinutes(wordCount),
  };
}

export function shouldShowToc(headings: TocHeading[]): boolean {
  return headings.length >= TOC_MIN_HEADINGS;
}
