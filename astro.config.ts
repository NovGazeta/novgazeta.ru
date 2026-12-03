import { globSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, envField } from 'astro/config';
import vercel from '@astrojs/vercel';
import { localeCodes, locales } from './src/config';
import pkg from './src/lib/pkg';

/** Hostname from PUBLIC_MEDIA_BASE_URL for Astro image.domains; skipped when empty (local public/). */
function mediaHostname(): string | undefined {
  const raw = process.env.PUBLIC_MEDIA_BASE_URL?.trim();
  if (!raw) return undefined;
  try {
    return new URL(raw).hostname;
  } catch {
    return undefined;
  }
}

/** Same roots as MarkdownProvider: env override, else per-locale markdownArticlesDir. */
function configuredMarkdownRoots(): string[] {
  const fromEnv = process.env.PRIVATE_MARKDOWN_ARTICLES_DIR?.trim().replace(/^['"]|['"]$/g, '');
  if (fromEnv) return [fromEnv];
  return localeCodes.map((code) => locales[code].markdownArticlesDir);
}

/**
 * NFT cannot see dynamic `fs.readdir` paths, so Vercel serverless omits markdown
 * unless we force-include it. Always emit project-root-relative `./…` paths —
 * absolute matches prefixed with `./` break `new URL(file, config.root)`.
 */
function markdownFilesForVercel(): string[] {
  const projectRoot = process.cwd();
  const files = new Set<string>();

  for (const root of configuredMarkdownRoots()) {
    const absRoot = path.resolve(projectRoot, root.trim());
    let matches: string[] = [];
    try {
      matches = globSync('**/*.md', { cwd: absRoot });
    } catch {
      continue;
    }

    for (const rel of matches) {
      const absFile = path.join(absRoot, rel);
      const projectRel = path.relative(projectRoot, absFile);
      if (projectRel.startsWith('..') || path.isAbsolute(projectRel)) {
        console.warn(
          `[astro.config] Skipping markdown outside project root for includeFiles: ${absFile}`
        );
        continue;
      }
      files.add(`./${projectRel.replace(/\\/g, '/')}`);
    }
  }

  return [...files];
}

const mediaHost = mediaHostname();

export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || pkg.homepage || 'https://astro-newspaper.vercel.app',
  output: 'server',
  adapter: vercel({
    webAnalytics: { enabled: true },
    imageService: true,
    includeFiles: markdownFilesForVercel(),
  }),
  image: {
    domains: [...(mediaHost ? [mediaHost] : [])],
    remotePatterns: [
      { protocol: 'https', hostname: '**.r2.dev' },
      { protocol: 'https', hostname: '**.cloudflarestorage.com' },
      { protocol: 'https', hostname: '**.supabase.co' },
      { protocol: 'https', hostname: '**.storage.supabase.co' },
    ],
  },
  env: {
    // Secrets are optional so markdown-only builds/tests don't require DB keys.
    validateSecrets: false,
    schema: {
      // ── Public (browser / site config) ────────────────────────────────────
      PUBLIC_SITE_NAME: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
        default: 'Astro Herald',
      }),
      PUBLIC_SITE_DESCRIPTION: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
      }),
      PUBLIC_SITE_URL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
        url: true,
        default: pkg.homepage || 'https://astro-newspaper.vercel.app',
      }),
      PUBLIC_EDITORIAL_EMAIL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
      }),
      PUBLIC_TELEGRAM_URL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
        url: true,
      }),
      PUBLIC_DONATE_URL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
        url: true,
      }),
      PUBLIC_NEWSLETTER_URL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
        url: true,
      }),
      /** Yandex.Metrika counter id (digits only). Empty / unset → counter not injected. */
      PUBLIC_YANDEX_METRIKA_ID: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
      }),
      PUBLIC_MEDIA_BASE_URL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
      }),
      /** Show article `source` link. Overrides `sharedSiteConfig.showArticleSource` when set. */
      PUBLIC_SHOW_ARTICLE_SOURCE: envField.boolean({
        context: 'client',
        access: 'public',
        optional: true,
        default: false,
      }),
      PUBLIC_SUPABASE_MEDIA_URL: envField.string({
        context: 'client',
        access: 'public',
        optional: true,
      }),
      // ── Public: data backend ──────────────────────────────────────────────
      PUBLIC_DATA_SOURCE: envField.enum({
        context: 'server',
        access: 'public',
        values: [
          'markdown',
          'turso',
          'supabase',
          'postgres',
          'sqlite',
          'md',
          'postgresql',
          'pg',
          'd1',
          'cloudflare-d1',
          'cloudflare_d1',
        ],
        default: 'markdown',
      }),
      PRIVATE_MARKDOWN_ARTICLES_DIR: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      // ── Private: Turso ────────────────────────────────────────────────────
      PRIVATE_TURSO_DATABASE_URL: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_TURSO_AUTH_TOKEN: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      // ── Private: Cloudflare D1 ────────────────────────────────────────────
      PRIVATE_CLOUDFLARE_ACCOUNT_ID: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_D1_DATABASE_ID: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_D1_API_TOKEN: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      // ── Private: Supabase ─────────────────────────────────────────────────
      PRIVATE_SUPABASE_URL: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_KEY: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_SERVICE_ROLE_KEY: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      // ── Private: Postgres ─────────────────────────────────────────────────
      PRIVATE_POSTGRES_URL: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_POSTGRES_SSL: envField.boolean({
        context: 'server',
        access: 'secret',
        optional: true,
        default: false,
      }),
      PRIVATE_POSTGRES_SSLMODE: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
        default: 'require',
      }),
      // ── Private: media upload ─────────────────────────────────────────────
      PRIVATE_MEDIA_UPLOAD_TARGET: envField.enum({
        context: 'server',
        access: 'secret',
        values: ['r2', 'supabase'],
        optional: true,
      }),
      PRIVATE_R2_ACCOUNT_ID: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_R2_ACCESS_KEY_ID: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_R2_SECRET_ACCESS_KEY: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_R2_BUCKET_NAME: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_R2_ENDPOINT: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_S3_ACCESS_KEY_ID: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_S3_SECRET_ACCESS_KEY: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_S3_BUCKET: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_S3_REGION: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
      PRIVATE_SUPABASE_S3_ENDPOINT: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
      }),
    },
  },
});
