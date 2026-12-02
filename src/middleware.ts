import { defineMiddleware } from 'astro:middleware';
import '@/lib/registerAstroEnv';
import { HTML_CDN_CACHE_CONTROL, HTML_CDN_CACHE_CONTROL_SHORT } from '@/lib/cacheHeaders';
import { resolveLocaleRouting } from '@/lib/localeRouting';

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
    return context.redirect(routing.location, 301);
  }

  if (routing?.type === 'rewrite') {
    // Keep the browser URL (prefixless) for canonicals / active nav.
    context.locals.publicPathname = pathname;
    // `next(path)` rewrites without re-entering this middleware (avoids redirect loops).
    const response = await next(routing.location);
    return applyHtmlCacheHeaders(pathname, response);
  }

  const response = await next();
  return applyHtmlCacheHeaders(pathname, response);
});
