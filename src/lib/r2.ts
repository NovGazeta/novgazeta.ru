/**
 * Public CDN / object-storage origin for media.
 * Empty or unset → assets are served from `public/` at the site root (`/`).
 */
function getMediaBaseUrl(): string {
  const fromProcess = process.env.PUBLIC_MEDIA_BASE_URL?.trim() || '';
  const fromImportMeta =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.PUBLIC_MEDIA_BASE_URL || '').trim()
      : '';
  return (fromProcess || fromImportMeta).replace(/\/+$/, '');
}

/**
 * Resolve a relative media path for the site.
 * - `PUBLIC_MEDIA_BASE_URL` set → `{base}/{path}` (R2 / Supabase CDN)
 * - unset or empty → `/{path}` (files under `public/`, e.g. `public/_assets/…` → `/_assets/…`)
 */
export function resolveR2Url(path?: string): string | undefined {
  if (!path) return undefined;
  if (path.startsWith('http://') || path.startsWith('https://')) return path;

  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  const mediaBase = getMediaBaseUrl();
  return mediaBase ? `${mediaBase}/${cleanPath}` : `/${cleanPath}`;
}
