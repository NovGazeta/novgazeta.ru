import { stripDuplicateLeadContent, stripHtmlToText } from '@/lib/reading';
import type { Article } from '@/lib/types';

/** Max items in `/rss.xml` (newest first). */
export const RSS_ITEM_LIMIT = 20;

export function resolveFeedMediaUrl(src: string | undefined, site: string): string | undefined {
  if (!src?.trim()) return undefined;
  const value = src.trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  const base = site.replace(/\/+$/, '');
  return `${base}${value.startsWith('/') ? '' : '/'}${value}`;
}

export function guessImageMime(url: string): string {
  const path = url.split('?')[0].toLowerCase();
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  if (path.endsWith('.gif')) return 'image/gif';
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.avif')) return 'image/avif';
  return 'image/jpeg';
}

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function absolutizeFeedHtml(html: string, site: string): string {
  const base = site.replace(/\/+$/, '');
  return html
    .replace(/(src|href)="\/(?!\/)/gi, `$1="${base}/`)
    .replace(/(src|href)='\/(?!\/)/gi, `$1='${base}/`);
}

/** Collapse runs of spaces/tabs but keep paragraph newlines for feed bodies. */
function normalizeFeedPlainText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function plainTextExcerpt(article: Article, maxLength = 320): string {
  // Excerpts stay single-line for <description>.
  const fromRaw = article.rawText?.replace(/\s+/g, ' ').trim();
  if (fromRaw) {
    return fromRaw.length > maxLength ? `${fromRaw.slice(0, maxLength).trimEnd()}…` : fromRaw;
  }

  const fromHtml = article.contentHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!fromHtml) return '';
  return fromHtml.length > maxLength ? `${fromHtml.slice(0, maxLength).trimEnd()}…` : fromHtml;
}

export function buildFeedDescription(article: Article): string {
  const subtitle = article.subtitle?.trim();
  if (subtitle) return subtitle;
  return plainTextExcerpt(article);
}

/** Full item body as plain text (no HTML) for `description` / `content:encoded`. */
export function buildFeedContent(article: Article, _site?: string): string {
  const parts: string[] = [];
  const subtitle = article.subtitle?.trim();
  if (subtitle) parts.push(subtitle);

  const fromRaw = article.rawText ? normalizeFeedPlainText(article.rawText) : '';
  if (fromRaw) {
    // Avoid repeating the subtitle when it already leads the stored plain text.
    const body =
      subtitle && fromRaw.startsWith(subtitle)
        ? fromRaw.slice(subtitle.length).trimStart()
        : fromRaw;
    if (body) parts.push(body);
  } else {
    const html = stripDuplicateLeadContent(article.contentHtml, article.title, article.subtitle);
    const plain = stripHtmlToText(html);
    if (plain) parts.push(plain);
  }

  return parts.join('\n\n').trim();
}

export function buildFeedCategories(article: Article): string[] {
  const categories = [article.rubric.name, ...article.tags.map((tag) => tag.name)]
    .map((name) => name.trim())
    .filter(Boolean);

  return [...new Set(categories)];
}

export function buildItemMediaCustomData(coverUrl: string | undefined): string {
  if (!coverUrl) return '';
  const safe = escapeXml(coverUrl);
  const type = escapeXml(guessImageMime(coverUrl));
  return [
    `<media:content url="${safe}" type="${type}" medium="image" />`,
    `<media:thumbnail url="${safe}" />`,
  ].join('');
}

export function buildItemCreatorCustomData(authorNames: string[]): string {
  if (!authorNames.length) return '';
  return `<dc:creator>${escapeXml(authorNames.join(', '))}</dc:creator>`;
}
