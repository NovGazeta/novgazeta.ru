import { splitPrefixedPath } from '@/lib/acceptNegotiation';
import { getDataProvider } from '@/lib/db';
import {
  getDefaultLocale,
  getLocaleConfig,
  isLocaleCode,
  type LocaleCode,
} from '@/lib/i18n';
import { getStaticPageContent } from '@/lib/localizedPages';
import { stripHtmlToText } from '@/lib/reading';
import {
  articleHref,
  getSiteDescription,
  getSiteName,
  getSiteUrl,
  homeHref,
  localeHref,
} from '@/lib/site';
import type { Article } from '@/lib/types';

export type MarkdownViewResult = {
  body: string;
  status: number;
};

function abs(pathname: string): string {
  const site = getSiteUrl().replace(/\/+$/, '');
  if (!pathname || pathname === '/') return `${site}/`;
  return `${site}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}

function articleBodyMarkdown(article: Article): string {
  const raw = article.rawText?.trim();
  if (raw) return raw;
  const plain = stripHtmlToText(article.contentHtml).replace(/\s+\n/g, '\n').trim();
  return plain;
}

function formatArticleMarkdown(article: Article): string {
  const authors =
    article.authors?.length > 0
      ? article.authors.map((a) => a.name).join(', ')
      : article.author?.name || '';
  const lines = [
    `# ${article.title}`,
    '',
    ...(article.subtitle?.trim() ? [`> ${article.subtitle.trim()}`, ''] : []),
    `- URL: ${abs(articleHref(article))}`,
    `- Published: ${article.publishedAt.toISOString()}`,
    ...(article.updatedAt ? [`- Updated: ${article.updatedAt.toISOString()}`] : []),
    ...(article.rubric?.name ? [`- Rubric: ${article.rubric.name}`] : []),
    ...(article.genre ? [`- Genre: ${article.genre}`] : []),
    ...(authors ? [`- Authors: ${authors}`] : []),
    ...(article.tags?.length
      ? [`- Tags: ${article.tags.map((t) => t.name).join(', ')}`]
      : []),
    '',
    articleBodyMarkdown(article),
    '',
  ];
  return lines.join('\n');
}

function notFoundMarkdown(locale: LocaleCode, requestedPath: string): string {
  const siteName = getSiteName(locale);
  return [
    '# Not Found',
    '',
    `The page \`${requestedPath}\` was not found on ${siteName}.`,
    '',
    'Try one of these entry points:',
    '',
    `- [Home](${abs(homeHref(locale))})`,
    `- [Sitemap](${abs('/sitemap.xml')})`,
    `- [llms.txt](${abs('/llms.txt')})`,
    `- [Search for Agents](${abs('/.well-known/search')})`,
    '',
  ].join('\n');
}

/** Strip a leading `/{locale}` from an internal path (after monolingual rewrite). */
export function splitLocalePath(pathname: string): { locale: LocaleCode; rest: string } {
  const split = splitPrefixedPath(pathname, isLocaleCode, getDefaultLocale());
  return { locale: split.locale as LocaleCode, rest: split.rest };
}

async function homeMarkdown(locale: LocaleCode): Promise<string> {
  const siteName = getSiteName(locale);
  const description = getSiteDescription(locale);
  const ui = getLocaleConfig(locale).ui;
  const provider = getDataProvider();
  const latest = await provider.getLatestArticles(1, 20, locale);

  const lines = [
    `# ${siteName}`,
    '',
    `> ${description}`,
    '',
    ui['home.pageDescription'] || '',
    '',
    '## Latest articles',
    '',
  ];

  if (latest.items.length === 0) {
    lines.push('_No published articles yet._', '');
  } else {
    for (const article of latest.items) {
      const note = article.subtitle?.trim() || article.rubric?.name || '';
      lines.push(
        note
          ? `- [${article.title}](${abs(articleHref(article))}): ${note}`
          : `- [${article.title}](${abs(articleHref(article))})`
      );
    }
    lines.push('');
  }

  lines.push(
    '## Discovery',
    '',
    `- [llms.txt](${abs('/llms.txt')})`,
    `- [RSS](${abs(localeHref(locale, 'rss.xml'))})`,
    `- [Sitemap](${abs('/sitemap.xml')})`,
    `- [Search for Agents](${abs('/.well-known/search')})`,
    ''
  );

  return lines.join('\n');
}

async function staticPageMarkdown(
  locale: LocaleCode,
  page: 'about' | 'support'
): Promise<string> {
  const content = getStaticPageContent(locale, page);
  const siteName = getSiteName(locale);
  const title = content.heading.replace(/\{siteName\}/g, siteName);
  const lead = content.lead.replace(/\{siteName\}/g, siteName);
  const lines = [`# ${title}`, '', lead, ''];

  for (const section of content.sections || []) {
    lines.push(`## ${section.heading}`, '');
    for (const p of section.paragraphs || []) {
      const text = p
        .replace(/\{siteName\}/g, siteName)
        .replace(/\{[^}]+\}[^{]*\{\/[^}]+\}/g, (m) =>
          m.replace(/\{[^}]+\}/g, '').replace(/\{\/[^}]+\}/g, '')
        )
        .replace(/\{[^}]+\}/g, '')
        .trim();
      if (text) lines.push(text, '');
    }
    for (const b of section.bullets || []) {
      const text = b
        .replace(/\{siteName\}/g, siteName)
        .replace(/\{[^}]+\}[^{]*\{\/[^}]+\}/g, (m) =>
          m.replace(/\{[^}]+\}/g, '').replace(/\{\/[^}]+\}/g, '')
        )
        .replace(/\{[^}]+\}/g, '')
        .trim();
      if (text) lines.push(`- ${text}`);
    }
    if ((section.bullets || []).length) lines.push('');
  }

  return lines.join('\n');
}

/**
 * Build a Markdown representation for an internal (locale-prefixed) document path.
 * `publicPath` is the browser URL (prefixless on monolingual sites).
 */
export async function buildMarkdownForPath(
  internalPath: string,
  publicPath: string
): Promise<MarkdownViewResult> {
  const { locale, rest } = splitLocalePath(internalPath);
  const segments = rest.replace(/^\/+/, '').split('/').filter(Boolean);

  try {
    // Home: / or /page/N
    if (rest === '/' || (segments[0] === 'page' && segments.length <= 2)) {
      const page = segments[0] === 'page' ? Math.max(1, Number(segments[1]) || 1) : 1;
      if (page === 1) {
        return { status: 200, body: await homeMarkdown(locale) };
      }
      const provider = getDataProvider();
      const result = await provider.getLatestArticles(page, 12, locale);
      const lines = [
        `# ${getSiteName(locale)} — page ${result.page}`,
        '',
        ...result.items.map((a) => `- [${a.title}](${abs(articleHref(a))})`),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'articles' && segments.length >= 2) {
      const slug = segments.slice(1).join('/');
      const article = await getDataProvider().getArticleBySlug(slug, locale);
      if (!article) {
        return { status: 404, body: notFoundMarkdown(locale, publicPath) };
      }
      return { status: 200, body: formatArticleMarkdown(article) };
    }

    if (segments[0] === 'about' && segments.length === 1) {
      return { status: 200, body: await staticPageMarkdown(locale, 'about') };
    }

    if (segments[0] === 'support' && segments.length === 1) {
      return { status: 200, body: await staticPageMarkdown(locale, 'support') };
    }

    if (segments[0] === 'authors' && segments.length === 1) {
      const authors = await getDataProvider().getAuthors(locale);
      const lines = [
        `# ${getLocaleConfig(locale).ui['authors.heading'] || 'Authors'}`,
        '',
        ...authors.map(
          (a) => `- [${a.name}](${abs(localeHref(locale, 'author', a.slug))})`
        ),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'author' && segments.length >= 2) {
      const slug = segments[1];
      const payload = await getDataProvider().getAuthorBySlug(slug, locale);
      if (!payload) {
        return { status: 404, body: notFoundMarkdown(locale, publicPath) };
      }
      const lines = [
        `# ${payload.author.name}`,
        '',
        ...(payload.author.role ? [`_${payload.author.role}_`, ''] : []),
        ...(payload.author.bio ? [payload.author.bio, ''] : []),
        '## Articles',
        '',
        ...payload.articles.map((a) => `- [${a.title}](${abs(articleHref(a))})`),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'rubrics' && segments.length === 1) {
      const rubrics = await getDataProvider().getRubricsWithCount(locale);
      const lines = [
        `# ${getLocaleConfig(locale).ui['rubrics.heading'] || 'Rubrics'}`,
        '',
        ...rubrics.map(
          (r) =>
            `- [${r.name}](${abs(localeHref(locale, 'rubric', r.slug))}) (${r.count})`
        ),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'rubric' && segments.length >= 2) {
      const slug = segments.slice(1).join('/');
      const payload = await getDataProvider().getArticlesByRubric(slug, 1, 50, locale);
      if (!payload) {
        return { status: 404, body: notFoundMarkdown(locale, publicPath) };
      }
      const lines = [
        `# ${payload.rubric.name}`,
        '',
        ...payload.result.items.map((a) => `- [${a.title}](${abs(articleHref(a))})`),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'tags' && segments.length === 1) {
      const tags = await getDataProvider().getTagsWithCount(locale);
      const lines = [
        `# ${getLocaleConfig(locale).ui['tags.heading'] || 'Tags'}`,
        '',
        ...tags.map(
          (t) => `- [${t.name}](${abs(localeHref(locale, 'tag', t.slug))}) (${t.count})`
        ),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'tag' && segments.length >= 2) {
      const slug = segments.slice(1).join('/');
      const payload = await getDataProvider().getArticlesByTag(slug, 1, 50, locale);
      if (!payload) {
        return { status: 404, body: notFoundMarkdown(locale, publicPath) };
      }
      const lines = [
        `# #${payload.tag.name}`,
        '',
        ...payload.result.items.map((a) => `- [${a.title}](${abs(articleHref(a))})`),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    if (segments[0] === 'archive') {
      if (segments.length === 1) {
        const years = await getDataProvider().getArchiveYears(locale);
        const lines = [
          `# ${getLocaleConfig(locale).ui['archive.heading'] || 'Archive'}`,
          '',
          ...years.map(
            (y) =>
              `- [${y.year}](${abs(localeHref(locale, 'archive', y.year))}) (${y.count})`
          ),
          '',
        ];
        return { status: 200, body: lines.join('\n') };
      }
      const year = Number(segments[1]);
      if (!Number.isFinite(year)) {
        return { status: 404, body: notFoundMarkdown(locale, publicPath) };
      }
      const result = await getDataProvider().getArticlesByYear(year, 1, 100, locale);
      const lines = [
        `# Archive ${year}`,
        '',
        ...result.items.map((a) => `- [${a.title}](${abs(articleHref(a))})`),
        '',
      ];
      return { status: 200, body: lines.join('\n') };
    }

    // Search / saved / unknown — still return useful Markdown (404 or short stub).
    if (segments[0] === 'search' || segments[0] === 'saved') {
      const title = segments[0] === 'search' ? 'Search' : 'Saved';
      return {
        status: 200,
        body: [
          `# ${title}`,
          '',
          segments[0] === 'search'
            ? 'Use the HTML search UI, or [Search for Agents](' +
              abs('/.well-known/search') +
              ') with `?q=`.'
            : 'Saved articles are stored in the browser (localStorage) and are not available via Markdown negotiation.',
          '',
          `- [Home](${abs(homeHref(locale))})`,
          `- [llms.txt](${abs('/llms.txt')})`,
          '',
        ].join('\n'),
      };
    }

    return { status: 404, body: notFoundMarkdown(locale, publicPath) };
  } catch {
    return { status: 404, body: notFoundMarkdown(locale, publicPath) };
  }
}

export function buildNotFoundMarkdown(
  locale: LocaleCode = getDefaultLocale(),
  requestedPath = '/'
): string {
  return notFoundMarkdown(locale, requestedPath);
}
