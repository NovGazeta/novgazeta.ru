import type { APIContext } from 'astro';
import { localeCodes } from '@/config';
import { getDataProvider } from '@/lib/db';
import { usesLocalePrefix } from '@/lib/i18n';
import { LOCALIZED_STATIC_PAGES } from '@/lib/localizedPages';
import { localeHref } from '@/lib/site';

interface SitemapEntry {
  loc: string;
}

function renderUrl({ loc }: SitemapEntry): string {
  return `  <url>\n    <loc>${loc}</loc>\n  </url>`;
}

export async function GET(context: APIContext) {
  const site = (context.site?.toString() || new URL(context.request.url).origin).replace(
    /\/$/,
    ''
  );
  const provider = getDataProvider();

  const [yearsByLocale, rubricsByLocale] = await Promise.all([
    Promise.all(localeCodes.map((locale) => provider.getArchiveYears(locale))),
    Promise.all(localeCodes.map((locale) => provider.getRubricsWithCount(locale))),
  ]);

  const localizedStatic = localeCodes.flatMap((locale) =>
    LOCALIZED_STATIC_PAGES.map((page) => ({
      loc: `${site}${localeHref(locale, page)}`,
    }))
  );

  // Monolingual home is already `${site}/`; only list per-locale homes when prefixed.
  const localizedHomes = usesLocalePrefix()
    ? localeCodes.map((locale) => ({
        loc: `${site}${localeHref(locale)}`,
      }))
    : [];

  // Omit always-noindex surfaces: /saved, /search.
  // Order: authors → archive + years → rubrics + rubric pages → tags.
  const localizedSections = localeCodes.flatMap((locale, i) => {
    const years = yearsByLocale[i] || [];
    const rubrics = rubricsByLocale[i] || [];

    return [
      { loc: `${site}${localeHref(locale, 'authors')}` },
      { loc: `${site}${localeHref(locale, 'archive')}` },
      ...years.map((y) => ({
        loc: `${site}${localeHref(locale, 'archive', y.year)}`,
      })),
      { loc: `${site}${localeHref(locale, 'rubrics')}` },
      ...rubrics.map((r) => ({
        loc: `${site}${localeHref(locale, 'rubric', r.slug)}`,
      })),
      { loc: `${site}${localeHref(locale, 'tags')}` },
    ];
  });

  const entries: SitemapEntry[] = [
    { loc: `${site}/` },
    ...localizedHomes,
    ...localizedStatic,
    ...localizedSections,
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(renderUrl).join('\n')}
</urlset>`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
