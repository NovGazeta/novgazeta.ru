(() => {
  const payload = window.__ASTRONEWS_I18N__;
  if (!payload) return;

  const { storageKey, defaultLocale, localeCodes, locales } = payload;
  const prefixLocale =
    typeof payload.prefixLocale === 'boolean' ? payload.prefixLocale : localeCodes.length > 1;
  const localizedStaticPages = Array.isArray(payload.localizedStaticPages)
    ? payload.localizedStaticPages
    : ['about', 'support'];

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  const localeAlt = localeCodes.map(escapeRegExp).join('|');
  const pageAlt = localizedStaticPages.map(escapeRegExp).join('|');
  const LOCALIZED_PAGE_RE =
    localeAlt && pageAlt
      ? new RegExp(`^/(${localeAlt})/(${pageAlt})/?$`, 'i')
      : /$^/;
  const LOCALE_PREFIX_RE = localeAlt ? new RegExp(`^/(${localeAlt})(?=/|$)`, 'i') : /$^/;

  function readStored() {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }

  function writeStored(code) {
    try {
      localStorage.setItem(storageKey, code);
    } catch {
      /* ignore quota / private mode */
    }
  }

  function matchLocale(tag) {
    if (!tag) return null;
    const normalized = String(tag).trim().toLowerCase().replace('_', '-');
    if (!normalized) return null;
    if (localeCodes.includes(normalized)) return normalized;
    const base = normalized.split('-')[0];
    return localeCodes.includes(base) ? base : null;
  }

  function localeFromPath(pathname) {
    const prefix = String(pathname || '').match(LOCALE_PREFIX_RE);
    if (prefix) {
      const code = prefix[1].toLowerCase();
      if (localeCodes.includes(code)) return code;
    }
    const match = String(pathname || '').match(LOCALIZED_PAGE_RE);
    if (!match) return null;
    const code = match[1].toLowerCase();
    return localeCodes.includes(code) ? code : null;
  }

  function localizedPageSlug(pathname) {
    const match = String(pathname || '').match(LOCALIZED_PAGE_RE);
    return match ? match[2].toLowerCase() : null;
  }

  function rewriteLocalePrefix(pathname, code) {
    const current = String(pathname || '');
    if (LOCALE_PREFIX_RE.test(current)) {
      return current.replace(LOCALE_PREFIX_RE, `/${code}`);
    }
    const slug = localizedPageSlug(current);
    if (slug) return `/${code}/${slug}`;
    return null;
  }

  function resolveLocale() {
    // Prefer the locale Astro rendered into <html data-locale>, then the URL prefix.
    const fromDom = document.documentElement.getAttribute('data-locale');
    if (fromDom && localeCodes.includes(fromDom)) return fromDom;

    const fromPath = localeFromPath(location.pathname);
    if (fromPath) return fromPath;

    const stored = readStored();
    if (stored && localeCodes.includes(stored)) return stored;

    const browserLanguages = Array.isArray(navigator.languages)
      ? navigator.languages
      : [navigator.language];
    for (const tag of browserLanguages) {
      const matched = matchLocale(tag);
      if (matched) return matched;
    }
    return defaultLocale;
  }

  /** Multilingual only: /authors → /{locale}/authors */
  const BARE_SECTION_RE =
    /^\/(authors?|rubrics?|tags?|archive|saved|search|about|support|page)(\/|$)/i;

  function localePath(locale, path) {
    if (!prefixLocale) {
      return path === '' || path == null ? '/' : `/${path}`;
    }
    return path === '' || path == null ? `/${locale}` : `/${locale}/${path}`;
  }

  function redirectBareSectionIfNeeded(locale) {
    if (!prefixLocale) return false;
    const pathname = String(location.pathname || '');
    if (localeFromPath(pathname)) return false;
    if (pathname === '/' || pathname === '') return false;
    if (!BARE_SECTION_RE.test(pathname)) return false;
    const next = `/${locale}${pathname}`.replace(/\/$/, '') + location.search + location.hash;
    location.replace(next);
    return true;
  }

  function getText(locale, key) {
    return (
      locales[locale]?.ui?.[key] ??
      locales[defaultLocale]?.ui?.[key] ??
      key
    );
  }

  function getBcp47(locale) {
    return locales[locale]?.bcp47 || locale;
  }

  function formatPlural(locale, keyPrefix, n) {
    const category = new Intl.PluralRules(getBcp47(locale)).select(n);
    const template =
      getText(locale, `${keyPrefix}.${category}`) ||
      getText(locale, `${keyPrefix}.other`);
    return String(template).replaceAll('{n}', String(n));
  }

  function fillTemplate(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
    );
  }

  function readTemplateVars(el) {
    const vars = {};
    const raw = el.getAttribute('data-i18n-vars');
    if (raw) {
      try {
        Object.assign(vars, JSON.parse(raw));
      } catch {
        /* ignore invalid JSON */
      }
    }
    if (el.hasAttribute('data-year')) vars.year = el.getAttribute('data-year');
    if (el.hasAttribute('data-page')) vars.page = el.getAttribute('data-page');
    return vars;
  }

  function applyAttrs(el, locale) {
    const raw = el.getAttribute('data-i18n-attr');
    if (!raw) return;
    raw.split(';').forEach((pair) => {
      const [attr, key] = pair.split(':').map((part) => part.trim());
      if (!attr || !key) return;
      el.setAttribute(attr, getText(locale, key));
    });
  }

  function applyLocalePaths(locale) {
    document.querySelectorAll('[data-locale-path]').forEach((el) => {
      const path = el.getAttribute('data-locale-path');
      if (path === null) return;
      el.setAttribute('href', localePath(locale, path));
    });
    document.querySelectorAll('[data-locale-home]').forEach((el) => {
      el.setAttribute('href', localePath(locale, ''));
    });
    document.querySelectorAll('[data-search-form]').forEach((el) => {
      el.setAttribute('data-search-locale', locale);
      if (el.tagName === 'FORM') {
        el.setAttribute('action', localePath(locale, 'search'));
      }
    });
  }

  function applyLocale(locale, { persist } = { persist: false }) {
    if (!locales[locale]) locale = defaultLocale;
    if (persist) writeStored(locale);

    document.documentElement.lang = locales[locale].htmlLang || locale;
    document.documentElement.dataset.locale = locale;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (!key) return;
      el.textContent = getText(locale, key);
    });

    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      if (!key) return;
      el.innerHTML = getText(locale, key);
    });

    document.querySelectorAll('[data-i18n-template]').forEach((el) => {
      const key = el.getAttribute('data-i18n-template');
      if (!key) return;
      el.textContent = fillTemplate(getText(locale, key), readTemplateVars(el));
    });

    document.querySelectorAll('[data-i18n-plural]').forEach((el) => {
      const key = el.getAttribute('data-i18n-plural');
      if (!key) return;
      const count = Number(el.getAttribute('data-count') || '0');
      el.textContent = formatPlural(locale, key, Number.isFinite(count) ? count : 0);
    });

    document.querySelectorAll('[data-i18n-month]').forEach((el) => {
      const monthIndex = Number(el.getAttribute('data-i18n-month'));
      if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) return;
      const raw = new Intl.DateTimeFormat(getBcp47(locale), {
        month: 'long',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(2020, monthIndex, 1)));
      el.textContent = raw.charAt(0).toUpperCase() + raw.slice(1);
    });

    document.querySelectorAll('[data-i18n-daymonth]').forEach((el) => {
      const iso = el.getAttribute('data-i18n-daymonth');
      if (!iso) return;
      el.textContent = new Intl.DateTimeFormat(getBcp47(locale), {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }).format(new Date(iso));
    });

    document.querySelectorAll('[data-i18n-date]').forEach((el) => {
      const iso = el.getAttribute('data-i18n-date');
      if (!iso) return;
      const style = el.getAttribute('data-i18n-date-style') || 'long';
      const options =
        style === 'medium'
          ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
          : { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' };
      el.textContent = new Intl.DateTimeFormat(getBcp47(locale), options).format(new Date(iso));
    });

    document.querySelectorAll('[data-i18n-attr]').forEach((el) => applyAttrs(el, locale));

    document.querySelectorAll('[data-i18n-brand]').forEach((el) => {
      el.textContent = locales[locale].brandName || locales[locale].siteName;
    });

    document.querySelectorAll('[data-i18n-site-name]').forEach((el) => {
      el.textContent = locales[locale].siteName;
    });

    document.querySelectorAll('[data-i18n-tagline]').forEach((el) => {
      el.textContent = locales[locale].tagline;
    });

    document.querySelectorAll('[data-i18n-footer-tagline]').forEach((el) => {
      el.textContent = locales[locale].footerTagline;
    });

    document.querySelectorAll('[data-i18n-rights]').forEach((el) => {
      const year = el.getAttribute('data-year') || '';
      const name = locales[locale].siteName;
      const rights = getText(locale, 'footer.rights');
      el.textContent = year ? `© ${year} «${name}». ${rights}` : `«${name}». ${rights}`;
    });

    applyLocalePaths(locale);

    document.querySelectorAll('[data-lang-option]').forEach((btn) => {
      const code = btn.getAttribute('data-lang-option');
      const active = code === locale;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    document.querySelectorAll('[data-bookmark-btn]').forEach((btn) => {
      const label = btn.querySelector('[data-bookmark-label]');
      if (!label) return;
      const pressed = btn.getAttribute('aria-pressed') === 'true';
      label.textContent = getText(locale, pressed ? 'save.saved' : 'save.button');
    });

    document.dispatchEvent(
      new CustomEvent('astronews:locale', { detail: { locale } })
    );
  }

  function switchLocale(code) {
    if (!code || !localeCodes.includes(code)) return;
    if (!prefixLocale) {
      applyLocale(code, { persist: true });
      return;
    }

    const rewritten = rewriteLocalePrefix(location.pathname, code);
    if (rewritten) {
      writeStored(code);
      const next = rewritten.replace(/\/$/, '') || `/${code}`;
      const current = location.pathname.replace(/\/$/, '') || '/';
      if (current !== next) {
        location.assign(next + location.search + location.hash);
        return;
      }
    }

    applyLocale(code, { persist: true });
  }

  function bind() {
    document.querySelectorAll('[data-lang-option]').forEach((btn) => {
      if (btn.dataset.i18nBound === '1') return;
      btn.dataset.i18nBound = '1';
      btn.addEventListener('click', () => {
        switchLocale(btn.getAttribute('data-lang-option'));
      });
    });
  }

  function boot() {
    const fromPath = localeFromPath(location.pathname);
    const locale = resolveLocale();
    if (redirectBareSectionIfNeeded(locale)) return;
    applyLocale(locale, { persist: fromPath ? true : !readStored() });
    bind();
    document.documentElement.classList.remove('i18n-pending');
  }

  // Failsafe: never leave the page invisible if runtime errors.
  window.setTimeout(() => {
    document.documentElement.classList.remove('i18n-pending');
  }, 1200);

  window.__astronewsApplyLocale = applyLocale;
  window.__astronewsResolveLocale = resolveLocale;
  window.__astronewsSwitchLocale = switchLocale;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  document.addEventListener('astro:page-load', () => {
    const locale = resolveLocale();
    applyLocale(locale, { persist: false });
    bind();
    document.documentElement.classList.remove('i18n-pending');
  });
})();
