export type NavLink = {
  href: string;
  /** i18n key under ui / used for data-i18n */
  labelKey: string;
  label: string;
  /** If set, client rewrites href on language change ('' = home). Prefixed only when multilingual. */
  localePath?:
    | ''
    | 'about'
    | 'support'
    | 'search'
    | 'authors'
    | 'rubrics'
    | 'tags'
    | 'archive'
    | 'saved'
    | 'rss.xml';
};

export type LocaleConfig = {
  /** Must match an entry in `localeCodes` from `src/config.ts`. */
  code: string;
  /** Short switcher label */
  label: string;
  htmlLang: string;
  bcp47: string;
  siteName: string;
  shortName: string;
  tagline: string;
  footerTagline: string;
  /**
   * Markdown articles root for PUBLIC_DATA_SOURCE=markdown (relative to cwd or absolute).
   * Overridden by `PRIVATE_MARKDOWN_ARTICLES_DIR` when set.
   */
  markdownArticlesDir: string;
  navMain: NavLink[];
  navChannels: NavLink[];
  footerSections: NavLink[];
  footerSubscribe: NavLink[];
  ui: Record<string, string>;
};

export type StaticPageId = 'about' | 'support';

export type StaticPageSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

export type StaticPageContent = {
  title: string;
  description: string;
  kicker: string;
  heading: string;
  lead: string;
  sections: StaticPageSection[];
};

/** Per-locale bundle: chrome/UI config + static page copy. */
export type LocaleDefinition = LocaleConfig & {
  pages: Record<StaticPageId, StaticPageContent>;
};
