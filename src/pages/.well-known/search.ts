import type { APIRoute } from 'astro';
import {
  agentSearchResponseHeaders,
  parseAgentSearchQuery,
  runAgentSearch,
} from '@/lib/agentSearch';
import { getSiteUrl } from '@/lib/site';

async function handle(context: Parameters<APIRoute>[0]): Promise<Response> {
  const parsed = await parseAgentSearchQuery(context.request, context.url);
  if (parsed.error) {
    return new Response(parsed.error, {
      status: parsed.status || 400,
      headers: agentSearchResponseHeaders(),
    });
  }

  const result = await runAgentSearch(parsed.query ?? '', { siteUrl: getSiteUrl() });
  return new Response(result.markdown, {
    status: 200,
    headers: agentSearchResponseHeaders(),
  });
}

export const GET: APIRoute = async (context) => handle(context);

/** RFC 10008 QUERY — plain text or JSON `{"q":"..."}` body. */
export const QUERY: APIRoute = async (context) => handle(context);

export const ALL: APIRoute = async (context) => {
  if (context.request.method.toUpperCase() === 'QUERY') {
    return handle(context);
  }
  return new Response('Method Not Allowed', {
    status: 405,
    headers: {
      ...agentSearchResponseHeaders(),
      Allow: 'GET, HEAD, QUERY',
    },
  });
};
