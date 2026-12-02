import type { APIContext } from 'astro';
import { getSiteUrl } from '@/lib/site';

export async function GET(_context: APIContext) {
  const site = getSiteUrl();

  const body = `User-agent: *
Allow: /
Allow: /.well-known/search
Allow: /llms.txt

Disallow: /search
Disallow: /search/

Sitemap: ${site}/sitemap.xml
`;

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
