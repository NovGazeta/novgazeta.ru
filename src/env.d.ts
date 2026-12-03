/// <reference types="astro/client" />
/// <reference path="../.astro/types.d.ts" />

declare namespace App {
  interface Locals {
    forcedLocale?: import('@/lib/i18n').LocaleCode;
    /** Browser pathname before monolingual locale rewrite (e.g. `/archive`). */
    publicPathname?: string;
    /** Set by middleware when Accept prefers text/markdown over text/html. */
    prefersMarkdown?: boolean;
  }
}

interface AstronewsI18nLocale {
  htmlLang: string;
  bcp47: string;
  siteName: string;
  shortName: string;
  tagline: string;
  footerTagline: string;
  brandName: string;
  ui: Record<string, string>;
}

interface AstronewsI18nPayload {
  storageKey: string;
  defaultLocale: string;
  localeCodes: string[];
  localizedStaticPages: string[];
  /** When false, public URLs omit `/{locale}` (single-locale site). */
  prefixLocale?: boolean;
  locales: Record<string, AstronewsI18nLocale>;
}

interface Window {
  __ASTRONEWS_I18N__?: AstronewsI18nPayload;
  __astronewsApplyLocale?: (locale: string, options?: { persist?: boolean }) => void;
  __astronewsResolveLocale?: () => string;
  __astronewsSwitchLocale?: (locale: string) => void;
  __monographHeaderBound?: boolean;
  __monographThemeBound?: boolean;
  /** Yandex.Metrika counter id after one-time init (ClientRouter-safe). */
  __astronewsYmBound?: number;
}
