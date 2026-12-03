import { HTML_CDN_CACHE_CONTROL } from '@/lib/cacheHeaders';

/** Content types this site can negotiate for HTML document routes. */
export const NEGOTIABLE_TYPES = ['text/html', 'text/markdown'] as const;
export type NegotiableType = (typeof NEGOTIABLE_TYPES)[number];

type AcceptEntry = { type: string; q: number; specificity: number };

function parseAccept(header: string): AcceptEntry[] {
  return header.split(',').map((raw) => {
    const parts = raw
      .trim()
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const type = (parts[0] || '*/*').toLowerCase();
    let q = 1;
    for (const param of parts.slice(1)) {
      const [name, value] = param.split('=').map((s) => s.trim());
      if (name === 'q') {
        const parsed = Number(value);
        if (!Number.isNaN(parsed)) q = Math.max(0, Math.min(1, parsed));
      }
    }
    const specificity = type === '*/*' ? 0 : type.endsWith('/*') ? 1 : 2;
    return { type, q, specificity };
  });
}

function matches(entry: AcceptEntry, candidate: string): boolean {
  if (entry.type === '*/*') return true;
  if (entry.type.endsWith('/*')) return candidate.startsWith(entry.type.slice(0, -1));
  return entry.type === candidate;
}

/**
 * Pick the preferred representation among `NEGOTIABLE_TYPES`.
 * Returns `null` when every matching type is explicitly rejected (q=0).
 * Default (missing/empty Accept): `text/html`.
 */
export function preferredNegotiableType(header: string | null | undefined): NegotiableType | null {
  if (!header?.trim()) return 'text/html';
  const entries = parseAccept(header);
  if (entries.length === 0) return 'text/html';

  let best: NegotiableType | null = null;
  let bestQ = -1;
  let bestSpecificity = -1;
  let bestPosition = Infinity;

  for (const candidate of NEGOTIABLE_TYPES) {
    let matched: AcceptEntry | null = null;
    let matchedPosition = Infinity;
    for (let idx = 0; idx < entries.length; idx++) {
      const e = entries[idx];
      if (!matches(e, candidate)) continue;
      if (
        matched === null ||
        e.specificity > matched.specificity ||
        (e.specificity === matched.specificity && idx < matchedPosition)
      ) {
        matched = e;
        matchedPosition = idx;
      }
    }
    if (matched === null) continue;
    if (matched.q <= 0) continue;

    if (
      matched.q > bestQ ||
      (matched.q === bestQ && matched.specificity > bestSpecificity) ||
      (matched.q === bestQ &&
        matched.specificity === bestSpecificity &&
        matchedPosition < bestPosition)
    ) {
      bestQ = matched.q;
      bestSpecificity = matched.specificity;
      bestPosition = matchedPosition;
      best = candidate;
    }
  }

  return best;
}

export function appendVaryAccept(headers: Headers): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', 'Accept');
    return;
  }
  const tokens = existing.split(',').map((s) => s.trim().toLowerCase());
  if (!tokens.includes('accept')) {
    headers.set('Vary', `${existing}, Accept`);
  }
}

/** HTML document routes that should negotiate Markdown (not assets / feeds). */
export function isNegotiableDocumentPath(pathname: string): boolean {
  if (!pathname || pathname === '/') return true;
  if (pathname.startsWith('/_astro') || pathname.startsWith('/.')) return false;
  const last = pathname.split('/').pop() || '';
  if (last.includes('.')) return false;
  return true;
}

export function markdownResponse(
  body: string,
  init?: { status?: number; cacheControl?: string }
): Response {
  const headers = new Headers({
    'Content-Type': 'text/markdown; charset=utf-8',
    'Cache-Control': init?.cacheControl || HTML_CDN_CACHE_CONTROL,
  });
  appendVaryAccept(headers);
  return new Response(body, { status: init?.status ?? 200, headers });
}

export function notAcceptableResponse(): Response {
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
  });
  appendVaryAccept(headers);
  return new Response('Not Acceptable', { status: 406, headers });
}

/**
 * Strip a leading `/{locale}` from an internal path (after monolingual rewrite).
 * Pure helper for tests — locale validity is checked by the caller / markdown views.
 */
export function splitPrefixedPath(
  pathname: string,
  isLocale: (code: string) => boolean,
  fallbackLocale: string
): { locale: string; rest: string } {
  const raw = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const path = raw.length > 1 ? raw.replace(/\/+$/, '') : '/';
  const segments = path.replace(/^\/+/, '').split('/').filter(Boolean);
  const first = segments[0]?.toLowerCase() || '';
  if (first && isLocale(first)) {
    const rest = segments.slice(1);
    return {
      locale: first,
      rest: rest.length ? `/${rest.join('/')}` : '/',
    };
  }
  return { locale: fallbackLocale, rest: path === '/' ? '/' : path };
}
