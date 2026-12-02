import { defineMiddleware } from 'astro:middleware';
import '@/lib/registerAstroEnv';
import {
  appendVaryAccept,
  isNegotiableDocumentPath,
  markdownResponse,
  notAcceptableResponse,
  preferredNegotiableType,
} from '@/lib/acceptNegotiation';
import { HTML_CDN_CACHE_CONTROL, HTML_CDN_CACHE_CONTROL_SHORT } from '@/lib/cacheHeaders';
import { resolveLocaleRouting } from '@/lib/localeRouting';
import { buildMarkdownForPath } from '@/lib/markdownViews';

function applyHtmlCacheHeaders(pathname: string, response: Response): Response {
  if (response.headers.has('Cache-Control')) {
    return response;
  }

  const contentType = response.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html')) {
    return response;
  }

  const isSearch =
    pathname.startsWith('/search') || /\/[a-z]{2}(-[a-z]+)?\/search(?:\/|$)/i.test(pathname);
  const value = isSearch ? HTML_CDN_CACHE_CONTROL_SHORT : HTML_CDN_CACHE_CONTROL;
  response.headers.set('Cache-Control', value);
  return response;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const pathname = context.url.pathname;
  const routing = resolveLocaleRouting(pathname, context.url.search);

  if (routing?.type === 'redirect') {
    const response = context.redirect(routing.location, 301);
    appendVaryAccept(response.headers);
    return response;
  }

  const publicPath = pathname;
  const internalPath = routing?.type === 'rewrite' ? routing.location.split('?')[0] : pathname;

  if (routing?.type === 'rewrite') {
    // Keep the browser URL (prefixless) for canonicals / active nav.
    context.locals.publicPathname = pathname;
  }

  const chosen = preferredNegotiableType(context.request.headers.get('accept'));
  context.locals.prefersMarkdown = chosen === 'text/markdown';

  const negotiable = isNegotiableDocumentPath(publicPath);

  if (negotiable && chosen === null) {
    return notAcceptableResponse();
  }

  if (negotiable && chosen === 'text/markdown') {
    const view = await buildMarkdownForPath(internalPath, publicPath);
    return markdownResponse(view.body, { status: view.status });
  }

  const response =
    routing?.type === 'rewrite' ? await next(routing.location) : await next();
  appendVaryAccept(response.headers);
  return applyHtmlCacheHeaders(pathname, response);
});
