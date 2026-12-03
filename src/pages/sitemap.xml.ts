import type { APIContext } from 'astro';
import { localeCodes } from '@/config';
import { getDataProvider } from '@/lib/db';
import { usesLocalePrefix } from '@/lib/i18n';
import { LOCALIZED_STATIC_PAGES } from '@/lib/localizedPages';
import { articleHref, localeHref } from '@/lib/site';
import {
  articleSitemapDate,
  buildSitemapLastmodIndex,
  lastmodFromIndex,
  toSitemapLastmod,
} from '@/lib/sitemap';

interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

function renderUrl({ loc, lastmod }: SitemapEntry): string {
  const lastmodTag = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : '';
  return `  <url>\n    <loc>${loc}</loc>${lastmodTag}\n  </url>`;
}

export async function GET(context: APIContext) {
  const site = (context.site?.toString() || new URL(context.request.url).origin).replace(
    /\/$/,
    ''
  );
  const provider = getDataProvider();
  const [articles, authorsByLocale, yearsByLocale, rubricsByLocale, tagsByLocale] =
    await Promise.all([
      // Metadata only — full HTML bodies timeout / overflow D1 REST responses on large corpora.
      provider.getAllArticlesForFeeds(undefined, { includeBody: false }),
      Promise.all(localeCodes.map((locale) => provider.getAuthors(locale))),
      Promise.all(localeCodes.map((locale) => provider.getArchiveYears(locale))),
      Promise.all(localeCodes.map((locale) => provider.getRubricsWithCount(locale))),
      Promise.all(localeCodes.map((locale) => provider.getTagsWithCount(locale))),
    ]);

  const lastmods = buildSitemapLastmodIndex(articles);
  const defaultLocale = localeCodes[0];
  const siteLatest = toSitemapLastmod(lastmods.byLocale.get(defaultLocale));

  const localizedStatic = localeCodes.flatMap((locale) =>
    LOCALIZED_STATIC_PAGES.map((page) => ({
      loc: `${site}${localeHref(locale, page)}`,
      // Static copy has no content mtime; use locale activity as a soft signal.
      lastmod: toSitemapLastmod(lastmods.byLocale.get(locale)),
    }))
  );

  // Monolingual home is already `${site}/`; only list per-locale homes when prefixed.
  const localizedHomes = usesLocalePrefix()
    ? localeCodes.map((locale) => ({
        loc: `${site}${localeHref(locale)}`,
        lastmod: toSitemapLastmod(lastmods.byLocale.get(locale)),
      }))
    : [];

  // Omit always-noindex surfaces: /saved, /search (and their pagination).
  const localizedSections = localeCodes.flatMap((locale) =>
    ['authors', 'archive', 'rubrics', 'tags'].map((page) => ({
      loc: `${site}${localeHref(locale, page)}`,
      lastmod: toSitemapLastmod(lastmods.byLocale.get(locale)),
    }))
  );

  const localizedYears = localeCodes.flatMap((locale, i) =>
    yearsByLocale[i].map((y) => ({
      loc: `${site}${localeHref(locale, 'archive', y.year)}`,
      lastmod: lastmodFromIndex(lastmods.byYear, locale, y.year),
    }))
  );

  const entries: SitemapEntry[] = [
    { loc: `${site}/`, lastmod: siteLatest },
    ...localizedHomes,
    ...localizedStatic,
    ...localizedSections,
    ...localizedYears,
    ...localeCodes.flatMap((locale, i) =>
      authorsByLocale[i].map((a) => ({
        loc: `${site}${localeHref(locale, 'author', a.slug)}`,
        lastmod: lastmodFromIndex(lastmods.byAuthor, locale, a.slug),
      }))
    ),
    ...localeCodes.flatMap((locale, i) =>
      rubricsByLocale[i].map((r) => ({
        loc: `${site}${localeHref(locale, 'rubric', r.slug)}`,
        lastmod: lastmodFromIndex(lastmods.byRubric, locale, r.slug),
      }))
    ),
    ...localeCodes.flatMap((locale, i) =>
      tagsByLocale[i].map((t) => ({
        loc: `${site}${localeHref(locale, 'tag', t.slug)}`,
        lastmod: lastmodFromIndex(lastmods.byTag, locale, t.slug),
      }))
    ),
    ...articles.map((a) => ({
      loc: `${site}${articleHref(a)}`,
      lastmod: toSitemapLastmod(articleSitemapDate(a)),
    })),
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(renderUrl).join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
