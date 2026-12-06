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
import { clearDbDegraded } from '@/lib/dbHealth';
import { getDefaultLocale } from '@/lib/i18n';
import { resolveLocaleRouting } from '@/lib/localeRouting';
import { buildMarkdownForPath } from '@/lib/markdownViews';
import { applySecurityHeaders } from '@/lib/securityHeaders';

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

function finalizeResponse(pathname: string, response: Response): Response {
  applySecurityHeaders(response.headers);
  return applyHtmlCacheHeaders(pathname, response);
}

function isRedirectToHome(response: Response, siteOrigin: string): boolean {
  if (response.status < 300 || response.status >= 400) return false;
  const location = response.headers.get('Location');
  if (!location) return false;
  try {
    const path = new URL(location, siteOrigin).pathname.replace(/\/+$/, '') || '/';
    return path === '/';
  } catch {
    return location === '/' || location === '';
  }
}

export const onRequest = defineMiddleware(async (context, next) => {
  clearDbDegraded();

  const pathname = context.url.pathname;
  const routing = resolveLocaleRouting(pathname, context.url.search);

  if (routing?.type === 'redirect') {
    const response = context.redirect(routing.location, 301);
    appendVaryAccept(response.headers);
    applySecurityHeaders(response.headers);
    return response;
  }

  const publicPath = pathname;
  const internalPath = routing?.type === 'rewrite' ? routing.location.split('?')[0] : pathname;

  if (routing?.type === 'rewrite') {
    // Keep the browser URL (prefixless) for canonicals / active nav.
    context.locals.publicPathname = pathname;
    // Survive Vercel dropping params.locale after next('/ru/…').
    context.locals.forcedLocale = getDefaultLocale();
  }

  const chosen = preferredNegotiableType(context.request.headers.get('accept'));
  context.locals.prefersMarkdown = chosen === 'text/markdown';

  const negotiable = isNegotiableDocumentPath(publicPath);

  if (negotiable && chosen === null) {
    const response = notAcceptableResponse();
    applySecurityHeaders(response.headers);
    return response;
  }

  if (negotiable && chosen === 'text/markdown') {
    const view = await buildMarkdownForPath(internalPath, publicPath);
    const response = markdownResponse(view.body, { status: view.status });
    applySecurityHeaders(response.headers);
    return response;
  }

  const response = routing?.type === 'rewrite' ? await next(routing.location) : await next();

  // If a [locale] page fell back to redirect('/') because locale params were
  // missing, turn that into a real 404 instead of bouncing to the homepage.
  // Skip intentional home redirects from `/` itself and bare `/page/N` clamps.
  const publicBase = publicPath.replace(/\/+$/, '') || '/';
  const mayBeMissingLocaleGuard =
    routing?.type === 'rewrite' &&
    publicBase !== '/' &&
    !publicBase.startsWith('/page/') &&
    isRedirectToHome(response, context.url.origin);

  if (mayBeMissingLocaleGuard) {
    const notFound = await context.rewrite('/404');
    appendVaryAccept(notFound.headers);
    return finalizeResponse(pathname, notFound);
  }

  appendVaryAccept(response.headers);
  return finalizeResponse(pathname, response);
});
