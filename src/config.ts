/**
 * Site essentials: enabled locales, shared (non-i18n) settings, locale registry.
 * Per-language copy, nav and static pages live in `src/config/locales/{code}.ts`.
 * Secrets stay in env (see `.env.example` / `astro.config.ts` env.schema).
 *
 * Locale presets:
 * - `./config/presets/ru` — single RU locale, prefixless URLs (default)
 * - `./config/presets/bilingual` — EN+RU example with `/{locale}/…` URLs
 */

import { LOCALIZED_STATIC_PAGES, sharedSiteConfig } from '@/config/shared';
import { localeBundles, localeCodes } from '@/config/presets/bilingual';
//import { localeBundles, localeCodes } from '@/config/presets/ru';
import type {
  LocaleConfig,
  LocaleDefinition,
  NavLink,
  StaticPageContent,
  StaticPageId,
} from '@/config/types';

export type {
  LocaleConfig,
  LocaleDefinition,
  NavLink,
  StaticPageContent,
  StaticPageId,
  StaticPageSection,
} from '@/config/types';

export { LOCALIZED_STATIC_PAGES, sharedSiteConfig };

export { localeCodes };
export type LocaleCode = (typeof localeCodes)[number];

const usesPrefix = localeCodes.length > 1;

function resolveNavHref(code: string, link: NavLink): NavLink {
  if (link.localePath === undefined) return link;
  const path = link.localePath;
  const href = usesPrefix
    ? path
      ? `/${code}/${path}`
      : `/${code}`
    : path
      ? `/${path}`
      : '/';
  return { ...link, href };
}

function resolveNavList(code: string, items: NavLink[]): NavLink[] {
  return items.map((item) => resolveNavHref(code, item));
}

function toLocaleConfig(def: LocaleDefinition): LocaleConfig {
  const { pages: _pages, ...cfg } = def;
  const code = def.code;
  return {
    ...cfg,
    navMain: resolveNavList(code, cfg.navMain),
    navChannels: resolveNavList(code, cfg.navChannels),
    footerSections: resolveNavList(code, cfg.footerSections),
    footerSubscribe: resolveNavList(code, cfg.footerSubscribe),
  };
}

/** Chrome / UI strings per locale (without static page bodies). */
export const locales: Record<LocaleCode, LocaleConfig> = Object.fromEntries(
  localeCodes.map((code) => [code, toLocaleConfig(localeBundles[code])])
) as Record<LocaleCode, LocaleConfig>;

/** About / support copy keyed by locale (from `src/config/locales/{code}.ts`). */
export const staticPages: Record<LocaleCode, Record<StaticPageId, StaticPageContent>> =
  Object.fromEntries(
    localeCodes.map((code) => [code, localeBundles[code].pages])
  ) as Record<LocaleCode, Record<StaticPageId, StaticPageContent>>;

/** @deprecated Use getLocaleConfig / sharedSiteConfig — kept name for gradual migration. */
export const siteConfig = {
  ...sharedSiteConfig,
  siteName: locales[localeCodes[0]].siteName,
  shortName: locales[localeCodes[0]].shortName,
};
