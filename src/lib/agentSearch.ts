import { sharedSiteConfig } from '@/config';
import { getDataProvider } from '@/lib/db';
import { articleHref } from '@/lib/localePaths';
import { stripHtmlToText } from '@/lib/reading';
import type { Article } from '@/lib/types';

function defaultSiteUrl(): string {
  return sharedSiteConfig.fallbackSiteUrl.replace(/\/+$/, '');
}

export const AGENT_SEARCH_MAX_QUERY_CHARS = 8000;
export const AGENT_SEARCH_MAX_BODY_BYTES = 64 * 1024;
/** Cloudflare Search for Agents default: maximum results = 10 chunks. */
export const AGENT_SEARCH_MAX_RESULTS = 10;
/** How many provider hits to hydrate/score before taking the top results. */
export const AGENT_SEARCH_CANDIDATE_LIMIT = 50;
/** Cloudflare Search for Agents default match threshold. */
export const AGENT_SEARCH_MATCH_THRESHOLD = 0.4;
export const AGENT_SEARCH_PASSAGE_CHARS = 4000;
export const AGENT_SEARCH_MISSING_QUERY = 'Missing query parameter: ?q=';

export const AGENT_SEARCH_INSTRUCTIONS =
  'Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.';

export const AGENT_SEARCH_DOCUMENTATION =
  'https://developers.cloudflare.com/ai-search/how-to/search-for-agents/';

export function agentSearchEndpointTemplate(siteUrl = defaultSiteUrl()): string {
  return `${siteUrl.replace(/\/+$/, '')}/.well-known/search?q={query}`;
}

/** Usage page when `q` is missing or empty (helps agents discover the API). */
export function buildAgentSearchUsageMarkdown(siteUrl = defaultSiteUrl()): string {
  const endpoint = `${siteUrl.replace(/\/+$/, '')}/.well-known/search`;
  return [
    '# Search for Agents',
    '',
    `\`${endpoint}\` is this site's Search for Agents endpoint. Send a natural-language question or keywords and get the most relevant passages as Markdown.`,
    '',
    '## Usage',
    '',
    '```sh',
    `curl --get '${endpoint}' --data-urlencode 'q=your query'`,
    '```',
    '',
    'URL-encode `q`. The response is `200` `text/markdown`: a `## (score:)` section per matching passage, or `No results found.`',
    '',
    '## Notes',
    '',
    `- Queries are trimmed and limited to ${AGENT_SEARCH_MAX_QUERY_CHARS} characters.`,
    '- `QUERY` with a `text/plain` or JSON `{"q": "..."}` body (UTF-8, up to 64 KiB) is also supported.',
    '',
    `Docs: ${AGENT_SEARCH_DOCUMENTATION}`,
    '',
  ].join('\n');
}

function normalizeQuery(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .slice(0, AGENT_SEARCH_MAX_QUERY_CHARS);
}

function articlePlainText(article: Article): string {
  const fromRaw = article.rawText?.replace(/\s+/g, ' ').trim();
  if (fromRaw) return fromRaw;
  return stripHtmlToText(article.contentHtml).replace(/\s+/g, ' ').trim();
}

function passageForArticle(article: Article): string {
  const parts: string[] = [`# ${article.title}`];
  if (article.subtitle?.trim()) {
    parts.push('', article.subtitle.trim());
  }

  const meta: string[] = [];
  if (article.rubric?.name) meta.push(`Rubric: ${article.rubric.name}`);
  if (article.authors?.length) {
    meta.push(`Authors: ${article.authors.map((a) => a.name).join(', ')}`);
  }
  if (article.tags?.length) {
    meta.push(`Tags: ${article.tags.map((t) => t.name).join(', ')}`);
  }
  if (meta.length) {
    parts.push('', meta.join('\n'));
  }

  const body = articlePlainText(article);
  if (body) {
    const clipped =
      body.length > AGENT_SEARCH_PASSAGE_CHARS
        ? `${body.slice(0, AGENT_SEARCH_PASSAGE_CHARS).trimEnd()}…`
        : body;
    parts.push('', clipped);
  }

  return parts.join('\n');
}

/** Simple lexical relevance in \[0, 1\] for ranking passages. */
export function scoreArticleForQuery(article: Article, query: string): number {
  const q = query.toLowerCase();
  if (!q) return 0;

  const title = (article.title || '').toLowerCase();
  const subtitle = (article.subtitle || '').toLowerCase();
  const tags = (article.tags ?? []).map((t) => t.name.toLowerCase()).join(' ');
  const authors = (article.authors ?? []).map((a) => a.name.toLowerCase()).join(' ');
  const rubric = (article.rubric?.name || '').toLowerCase();
  const body = articlePlainText(article).toLowerCase();

  let score = 0;
  if (title === q) score += 1;
  else if (title.includes(q)) score += 0.85;
  else {
    const words = q.split(/\s+/).filter((w) => w.length > 1);
    if (words.length && words.every((w) => title.includes(w))) score += 0.7;
  }

  if (subtitle.includes(q)) score += 0.35;
  if (tags.includes(q)) score += 0.3;
  if (authors.includes(q)) score += 0.25;
  if (rubric.includes(q)) score += 0.2;
  if (body.includes(q)) score += 0.4;

  const words = q.split(/\s+/).filter((w) => w.length > 2);
  if (words.length > 1) {
    const hits = words.filter((w) => body.includes(w) || title.includes(w)).length;
    score += (hits / words.length) * 0.25;
  }

  return Math.min(1, Math.round(score * 1000) / 1000);
}

export function formatAgentSearchResultsMarkdown(
  query: string,
  articles: Array<{ article: Article; score: number }>,
  siteUrl = defaultSiteUrl()
): string {
  if (articles.length === 0) {
    return 'No results found.\n';
  }

  const blocks = [`# Search results for: ${JSON.stringify(query)}`, ''];

  const origin = siteUrl.replace(/\/+$/, '');
  for (const [index, { article, score }] of articles.entries()) {
    const loc = `${origin}${articleHref(article)}`;
    const heading = `## ${loc} (score: ${score.toFixed(3)})`;
    blocks.push(heading, '', passageForArticle(article));
    if (index < articles.length - 1) {
      blocks.push('', '---', '');
    } else {
      blocks.push('');
    }
  }

  return blocks.join('\n');
}

export async function runAgentSearch(
  query: string,
  options?: { siteUrl?: string }
): Promise<{
  query: string;
  markdown: string;
  count: number;
}> {
  const siteUrl = options?.siteUrl || defaultSiteUrl();
  const q = normalizeQuery(query);
  if (!q) {
    // Present-but-empty `q` → usage page (discovery). Missing `q` is rejected in parseAgentSearchQuery.
    return { query: '', markdown: buildAgentSearchUsageMarkdown(siteUrl), count: 0 };
  }

  const provider = getDataProvider();
  // Cap candidates so D1/SQLite hydrate (`IN (…)`) stays under bind limits and responses stay fast.
  // includeBody: passages need plain_text / HTML (UI search omits bodies by default).
  const page = await provider.searchArticlesPaginated(q, 1, AGENT_SEARCH_CANDIDATE_LIMIT, undefined, {
    includeBody: true,
  });
  // Newest first (same as /search). Score is kept for the Markdown `(score:)` field + threshold filter.
  const ranked = page.items
    .map((article) => ({ article, score: scoreArticleForQuery(article, q) }))
    .filter((row) => row.score >= AGENT_SEARCH_MATCH_THRESHOLD)
    .sort(
      (a, b) =>
        b.article.publishedAt.getTime() - a.article.publishedAt.getTime() || b.score - a.score
    )
    .slice(0, AGENT_SEARCH_MAX_RESULTS);

  return {
    query: q,
    markdown: formatAgentSearchResultsMarkdown(q, ranked, siteUrl),
    count: ranked.length,
  };
}

export async function parseAgentSearchQuery(
  request: Request,
  url: URL
): Promise<{
  query: string | null;
  error?: string;
  status?: number;
}> {
  const method = request.method.toUpperCase();

  if (method === 'GET' || method === 'HEAD') {
    if (!url.searchParams.has('q')) {
      return { query: null, error: AGENT_SEARCH_MISSING_QUERY, status: 400 };
    }
    return { query: normalizeQuery(url.searchParams.get('q')) };
  }

  if (method === 'QUERY') {
    const hasUrlQ = url.searchParams.has('q');
    const fromUrl = hasUrlQ ? normalizeQuery(url.searchParams.get('q')) : '';
    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    const buf = await request.arrayBuffer();
    if (buf.byteLength > AGENT_SEARCH_MAX_BODY_BYTES) {
      return { query: null, error: 'Request body too large', status: 413 };
    }
    const text = new TextDecoder('utf-8').decode(buf).trim();

    if (contentType.includes('application/json')) {
      try {
        const json = text ? (JSON.parse(text) as { q?: unknown }) : {};
        if (typeof json.q === 'string') {
          return { query: normalizeQuery(json.q) };
        }
        if (hasUrlQ) return { query: fromUrl };
        return { query: null, error: AGENT_SEARCH_MISSING_QUERY, status: 400 };
      } catch {
        return { query: null, error: 'Invalid JSON body', status: 400 };
      }
    }

    // text/plain (default for QUERY) — whole body is the query
    if (text) return { query: normalizeQuery(text) };
    if (hasUrlQ) return { query: fromUrl };
    return { query: null, error: AGENT_SEARCH_MISSING_QUERY, status: 400 };
  }

  return { query: null, error: 'Method Not Allowed', status: 405 };
}

export function agentSearchResponseHeaders(): HeadersInit {
  return {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Accept-Query': 'text/plain, application/json',
    'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=120',
  };
}
