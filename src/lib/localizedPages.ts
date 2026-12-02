import {
  LOCALIZED_STATIC_PAGES,
  localeCodes,
  staticPages,
  type LocaleCode,
  type StaticPageId,
} from '@/config';
import { getDefaultLocale, isLocaleCode, usesLocalePrefix } from '@/lib/i18n';
import { localeHref } from '@/lib/localePaths';

export { LOCALIZED_STATIC_PAGES };
export type { StaticPageId };

export function localizedHref(locale: LocaleCode, page: StaticPageId): string {
  return localeHref(locale, page);
}

export function getStaticPageContent(locale: LocaleCode, page: StaticPageId) {
  return staticPages[locale][page];
}

export function parseLocaleParam(value: string | undefined): LocaleCode | null {
  return isLocaleCode(value) ? value : null;
}

/**
 * Resolve `[locale]` for a page. Prefers a valid route param; an *invalid*
 * param (e.g. `/xx/…`) yields null → caller should `rewrite('/404')`.
 * When the param is missing entirely (Vercel can drop it after
 * `next('/ru/…')`), fall back to middleware `forcedLocale` / sole locale.
 */
export function resolveRouteLocale(
  paramsLocale: string | undefined,
  locals?: { forcedLocale?: LocaleCode }
): LocaleCode | null {
  if (paramsLocale != null && paramsLocale !== '') {
    return parseLocaleParam(paramsLocale);
  }
  if (locals?.forcedLocale) return locals.forcedLocale;
  if (!usesLocalePrefix()) return getDefaultLocale();
  return null;
}

/** Prefer Accept-Language match, otherwise first configured locale. */
export function localeFromAcceptLanguage(header: string | null): LocaleCode {
  if (!header) return localeCodes[0];
  const tags = header.split(',').map((part) => part.trim().split(';')[0] || '');
  for (const tag of tags) {
    const normalized = tag.toLowerCase().replace('_', '-');
    const exact = localeCodes.find((code) => code === normalized);
    if (exact) return exact;
    const base = normalized.split('-')[0] || '';
    const matched = localeCodes.find((code) => code === base);
    if (matched) return matched;
  }
  return localeCodes[0];
}

export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match
  );
}

type LinkCtx = {
  locale: LocaleCode;
  siteName: string;
  telegramUrl: string;
  donateUrl: string;
  newsletterUrl: string;
  editorialEmail: string;
};

/** Expand lightweight {tag}...{/tag} markers used in static page copy. */
export function renderStaticRichText(input: string, ctx: LinkCtx): string {
  let text = fillTemplate(input, { siteName: ctx.siteName });

  const wrap = (
    open: string,
    close: string,
    href: string,
    options?: { label?: string; external?: boolean }
  ) => {
    const re = new RegExp(`\\{${open}\\}([\\s\\S]*?)\\{/${close}\\}`, 'g');
    text = text.replace(re, (_m, inner: string) => {
      const body = options?.label ?? inner;
      const attrs = options?.external
        ? ` href="${href}" target="_blank" rel="noopener noreferrer"`
        : ` href="${href}"`;
      return `<a${attrs}>${body}</a>`;
    });
  };

  const conditional = (name: string, enabled: boolean) => {
    const re = new RegExp(`\\{${name}\\}([\\s\\S]*?)\\{/${name}\\}`, 'g');
    text = text.replace(re, (_m, inner: string) => (enabled ? inner : ''));
  };

  conditional('telegram', Boolean(ctx.telegramUrl));
  conditional('donate', Boolean(ctx.donateUrl));
  conditional('hasDonate', Boolean(ctx.donateUrl));
  conditional('noDonate', !ctx.donateUrl);
  conditional('newsletter', Boolean(ctx.newsletterUrl));
  conditional('email', Boolean(ctx.editorialEmail));

  wrap('authors', 'authors', localeHref(ctx.locale, 'authors'));
  wrap('archive', 'archive', localeHref(ctx.locale, 'archive'));
  wrap('rss', 'rss', localeHref(ctx.locale, 'rss.xml'));
  wrap('saved', 'saved', localeHref(ctx.locale, 'saved'));
  wrap('rubrics', 'rubrics', localeHref(ctx.locale, 'rubrics'));
  wrap('about', 'about', localizedHref(ctx.locale, 'about'));
  wrap('support', 'support', localizedHref(ctx.locale, 'support'));

  if (ctx.telegramUrl) {
    wrap('telegramLink', 'telegramLink', ctx.telegramUrl, { external: true });
  } else {
    text = text.replace(/\{telegramLink\}[\s\S]*?\{\/telegramLink\}/g, '');
  }

  if (ctx.donateUrl) {
    wrap('donateLink', 'donateLink', ctx.donateUrl, { external: true });
  } else {
    text = text.replace(/\{donateLink\}[\s\S]*?\{\/donateLink\}/g, '');
  }

  if (ctx.newsletterUrl) {
    wrap('newsletterLink', 'newsletterLink', ctx.newsletterUrl, { external: true });
  } else {
    text = text.replace(/\{newsletterLink\}[\s\S]*?\{\/newsletterLink\}/g, '');
  }

  if (ctx.editorialEmail) {
    text = text.replace(
      /\{emailLink\}/g,
      `<a href="mailto:${ctx.editorialEmail}">${ctx.editorialEmail}</a>`
    );
  }

  return text;
}
