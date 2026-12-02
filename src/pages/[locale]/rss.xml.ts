import type { APIContext } from 'astro';
import { parseLocaleParam } from '@/lib/localizedPages';
import { createLocaleRssResponse } from '@/lib/rssFeed';

export async function GET(context: APIContext) {
  const locale = parseLocaleParam(
    typeof context.params.locale === 'string' ? context.params.locale : undefined
  );
  if (!locale) {
    return new Response('Not found', { status: 404 });
  }

  return createLocaleRssResponse(locale);
}
