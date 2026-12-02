import type { APIContext } from 'astro';
import { getDefaultLocale } from '@/lib/i18n';
import { buildLlmsTxt } from '@/lib/llmsTxt';

/** Site-root llms.txt (v2.1) for AI agents — https://llmstxt.org/ */
export async function GET(_context: APIContext) {
  const body = await buildLlmsTxt(getDefaultLocale());

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=600, stale-while-revalidate=86400',
    },
  });
}
