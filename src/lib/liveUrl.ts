/** Docs / .env.example hosts that must never appear as live CTAs. */
const PLACEHOLDER_HOST_RE =
  /^(?:.+\.)?(?:example\.com|example\.org|example\.net|yourdomain\.com|your-edition\.org)$/i;
const PLACEHOLDER_TELEGRAM_RE = /t\.me\/(?:example[_-]?channel|your[_-]?channel)\/?$/i;
const PLACEHOLDER_PATH_RE = /\/your[_-]?edition\/?$/i;

export function isLivePublicUrl(raw: string | undefined | null): boolean {
  const value = raw?.trim() || '';
  if (!value) return false;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (PLACEHOLDER_HOST_RE.test(url.hostname)) return false;
  if (PLACEHOLDER_TELEGRAM_RE.test(value)) return false;
  if (PLACEHOLDER_PATH_RE.test(url.pathname)) return false;
  return true;
}

export function isLiveEmail(raw: string | undefined | null): boolean {
  const value = raw?.trim() || '';
  if (!value.includes('@')) return false;

  const domain = value.slice(value.lastIndexOf('@') + 1).toLowerCase();
  if (!domain || domain.includes(' ')) return false;
  if (PLACEHOLDER_HOST_RE.test(domain)) return false;
  return true;
}
