import { getDataProvider } from '@/lib/db';
import { getLocaleConfig, isMultilingual, type LocaleCode } from '@/lib/i18n';
import { formatLlmsTxt, type LlmsTxtLink } from '@/lib/llmsTxtFormat';
import {
  articleHref,
  getSiteDescription,
  getSiteName,
  getSiteUrl,
  homeHref,
  localeHref,
} from '@/lib/site';

export { formatLlmsTxt } from '@/lib/llmsTxtFormat';
export type { LlmsTxtInput, LlmsTxtLink } from '@/lib/llmsTxtFormat';

const RECENT_ARTICLE_LIMIT = 12;

/** Build an llms.txt overview for agents from live site config + content. */
export async function buildLlmsTxt(locale: LocaleCode): Promise<string> {
  const provider = getDataProvider();
  const localeCfg = getLocaleConfig(locale);

  let articles: LlmsTxtLink[] = [];
  try {
    const recent = await provider.getLatestArticles(1, RECENT_ARTICLE_LIMIT, locale);
    articles = recent.items.map((article) => ({
      title: article.title,
      path: articleHref(article),
      note: article.subtitle?.trim() || article.rubric?.name || undefined,
    }));
  } catch {
    articles = [];
  }

  return formatLlmsTxt({
    siteName: getSiteName(locale),
    description: getSiteDescription(locale),
    footerTagline: localeCfg.footerTagline,
    siteUrl: getSiteUrl(),
    locale,
    multilingual: isMultilingual(),
    mainPages: [
      { title: 'Home', path: homeHref(locale), note: 'Latest articles feed' },
      {
        title: 'About',
        path: localeHref(locale, 'about'),
        note: 'Mission, editorial principles, contact',
      },
      {
        title: 'Support',
        path: localeHref(locale, 'support'),
        note: 'How readers can support the publication',
      },
      { title: 'Authors', path: localeHref(locale, 'authors'), note: 'Author index' },
      { title: 'Rubrics', path: localeHref(locale, 'rubrics'), note: 'Section / desk index' },
      { title: 'Tags', path: localeHref(locale, 'tags'), note: 'Topic tags' },
      { title: 'Archive', path: localeHref(locale, 'archive'), note: 'Browse by year' },
    ],
    discovery: [
      {
        title: 'RSS feed',
        path: localeHref(locale, 'rss.xml'),
        note: 'Latest articles as RSS 2.0',
      },
      {
        title: 'Search for Agents',
        path: '/.well-known/search',
        note: 'GET `?q=` — Markdown passages ranked for agent retrieval',
      },
      { title: 'XML sitemap', path: '/sitemap.xml', note: 'Indexable URL list' },
      { title: 'Robots policy', path: '/robots.txt', note: 'Crawler allow / disallow rules' },
    ],
    articles,
  });
}
