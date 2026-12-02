import type { APIContext } from 'astro';
import { localeCodes } from '@/config';
import { getDataProvider } from '@/lib/db';
import { usesLocalePrefix } from '@/lib/i18n';
import { LOCALIZED_STATIC_PAGES } from '@/lib/localizedPages';
import { articleHref, localeHref } from '@/lib/site';

interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

function toLastmod(date: Date | undefined): string | undefined {
  if (!date || Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

function renderUrl({ loc, lastmod }: SitemapEntry): string {
  const lastmodTag = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : '';
  return `  <url>\n    <loc>${loc}</loc>${lastmodTag}\n  </url>`;
}

export async function GET(context: APIContext) {
  const site = context.site!.toString().replace(/\/$/, '');
  const provider = getDataProvider();
  const [articles, authorsByLocale, yearsByLocale, rubricsByLocale, tagsByLocale] =
    await Promise.all([
      provider.getAllArticlesForFeeds(),
      Promise.all(localeCodes.map((locale) => provider.getAuthors(locale))),
      Promise.all(localeCodes.map((locale) => provider.getArchiveYears(locale))),
      Promise.all(localeCodes.map((locale) => provider.getRubricsWithCount(locale))),
      Promise.all(localeCodes.map((locale) => provider.getTagsWithCount(locale))),
    ]);

  const localizedStatic = localeCodes.flatMap((locale) =>
    LOCALIZED_STATIC_PAGES.map((page) => ({ loc: `${site}${localeHref(locale, page)}` }))
  );

  // Monolingual home is already `${site}/`; only list per-locale homes when prefixed.
  const localizedHomes = usesLocalePrefix()
    ? localeCodes.map((locale) => ({ loc: `${site}${localeHref(locale)}` }))
    : [];
  const localizedSections = localeCodes.flatMap((locale) =>
    ['authors', 'archive', 'rubrics', 'tags', 'saved', 'search'].map((page) => ({
      loc: `${site}${localeHref(locale, page)}`,
    }))
  );
  const localizedYears = localeCodes.flatMap((locale, i) =>
    yearsByLocale[i].map((y) => ({ loc: `${site}${localeHref(locale, 'archive', y.year)}` }))
  );

  const entries: SitemapEntry[] = [
    { loc: `${site}/` },
    ...localizedHomes,
    ...localizedStatic,
    ...localizedSections,
    ...localizedYears,
    ...localeCodes.flatMap((locale, i) =>
      authorsByLocale[i].map((a) => ({ loc: `${site}${localeHref(locale, 'author', a.slug)}` }))
    ),
    ...localeCodes.flatMap((locale, i) =>
      rubricsByLocale[i].map((r) => ({ loc: `${site}${localeHref(locale, 'rubric', r.slug)}` }))
    ),
    ...localeCodes.flatMap((locale, i) =>
      tagsByLocale[i].map((t) => ({ loc: `${site}${localeHref(locale, 'tag', t.slug)}` }))
    ),
    ...articles.map((a) => ({
      loc: `${site}${articleHref(a)}`,
      lastmod: toLastmod(a.updatedAt ?? a.publishedAt),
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
