/** Baseline browser hardening for HTML/API responses (SSR + edge). */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // Vercel terminates TLS; HSTS still useful for browser pin on the apex domain.
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
};

/**
 * Apply security headers in production only.
 * `Cross-Origin-Opener-Policy: same-origin` breaks Vite HMR locally and can
 * trigger a tight full-page reload loop against `/`.
 */
export function applySecurityHeaders(headers: Headers): void {
  if (!import.meta.env.PROD) return;
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
}
