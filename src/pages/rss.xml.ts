import type { APIContext } from 'astro';
import { getDefaultLocale, usesLocalePrefix } from '@/lib/i18n';
import { localeFromAcceptLanguage } from '@/lib/localizedPages';
import { localeHref } from '@/lib/site';

/** Unprefixed feed → locale-scoped RSS (rewrite when monolingual, redirect when multilingual). */
export async function GET(context: APIContext) {
  const locale =
    localeFromAcceptLanguage(context.request.headers.get('accept-language')) || getDefaultLocale();

  if (!usesLocalePrefix()) {
    return context.rewrite(`/${getDefaultLocale()}/rss.xml`);
  }

  return context.redirect(localeHref(locale, 'rss.xml'), 301);
}
