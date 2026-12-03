import rss from '@astrojs/rss';
import { getDataProvider } from '@/lib/db';
import { getLocaleConfig, type LocaleCode } from '@/lib/i18n';
import {
  buildFeedCategories,
  buildFeedContent,
  buildFeedDescription,
  buildItemCreatorCustomData,
  buildItemMediaCustomData,
  escapeXml,
  guessImageMime,
  resolveFeedMediaUrl,
  RSS_ITEM_LIMIT,
} from '@/lib/rss';
import { articleHref, getSiteName, getSiteUrl, homeHref, localeHref } from '@/lib/site';

/** Build a locale-scoped RSS 2.0 response (plain-text items, newest first). */
export async function createLocaleRssResponse(locale: LocaleCode): Promise<Response> {
  const provider = getDataProvider();
  // Paginated latest — avoids full-corpus D1 fetches; capped for feed size.
  const page = await provider.getLatestArticles(1, RSS_ITEM_LIMIT, locale);
  const articles = page.items;
  const site = getSiteUrl();
  const siteName = getSiteName(locale);
  const ui = getLocaleConfig(locale).ui;
  const home = homeHref(locale);
  const feedUrl = `${site}${localeHref(locale, 'rss.xml')}`;
  const feedDescription = ui['rss.feedDescription'] || ui['home.pageDescription'] || siteName;

  const response = await rss({
    title: siteName,
    description: feedDescription,
    site,
    xmlns: {
      atom: 'http://www.w3.org/2005/Atom',
      dc: 'http://purl.org/dc/elements/1.1/',
      media: 'http://search.yahoo.com/mrss/',
    },
    customData: [
      `<language>${escapeXml(locale)}</language>`,
      `<lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
      `<atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
      '<image>',
      `<url>${escapeXml(`${site}/og-default.jpg`)}</url>`,
      `<title>${escapeXml(siteName)}</title>`,
      `<link>${escapeXml(`${site}${home}`)}</link>`,
      '</image>',
    ].join(''),
    trailingSlash: false,
    items: articles.map((article) => {
      const authors =
        article.authors && article.authors.length > 0
          ? article.authors
          : article.author
            ? [article.author]
            : [];
      const authorNames = authors.map((a) => a.name).filter(Boolean);
      const coverUrl = resolveFeedMediaUrl(article.coverImage, site);
      const description = buildFeedDescription(article);

      return {
        title: article.title,
        pubDate: article.publishedAt,
        description,
        content: buildFeedContent(article, site),
        link: articleHref(article),
        categories: buildFeedCategories(article),
        author: authorNames.join(', ') || undefined,
        enclosure: coverUrl
          ? {
              url: coverUrl,
              length: 0,
              type: guessImageMime(coverUrl),
            }
          : undefined,
        customData: [
          buildItemCreatorCustomData(authorNames),
          buildItemMediaCustomData(coverUrl),
        ].join(''),
      };
    }),
  });

  response.headers.set(
    'Cache-Control',
    'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400'
  );
  return response;
}
