import type { APIContext } from 'astro';
import { resolveRouteLocale } from '@/lib/localizedPages';
import { createLocaleRssResponse } from '@/lib/rssFeed';

export async function GET(context: APIContext) {
  const locale = resolveRouteLocale(
    typeof context.params.locale === 'string' ? context.params.locale : undefined,
    context.locals
  );
  if (!locale) {
    return new Response('Not found', { status: 404 });
  }

  return createLocaleRssResponse(locale);
}
