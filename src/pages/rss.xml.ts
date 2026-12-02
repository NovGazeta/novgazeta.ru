import type { APIContext } from 'astro';
import { getDefaultLocale, usesLocalePrefix } from '@/lib/i18n';
import { localeFromAcceptLanguage } from '@/lib/localizedPages';
import { createLocaleRssResponse } from '@/lib/rssFeed';
import { localeHref } from '@/lib/site';

/**
 * Unprefixed feed.
 * Monolingual: serve the default-locale feed here (middleware must not rewrite
 * `/rss.xml` — `next('/ru/rss.xml')` drops `params.locale` on Vercel and 404s).
 * Multilingual: 301 to `/{locale}/rss.xml` from Accept-Language.
 */
export async function GET(context: APIContext) {
  if (!usesLocalePrefix()) {
    return createLocaleRssResponse(getDefaultLocale());
  }

  const locale =
    localeFromAcceptLanguage(context.request.headers.get('accept-language')) || getDefaultLocale();
  return context.redirect(localeHref(locale, 'rss.xml'), 301);
}
