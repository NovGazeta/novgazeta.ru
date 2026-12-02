import '@/lib/registerAstroEnv';
import { PUBLIC_DATA_SOURCE } from 'astro:env/server';
import type { DataProvider } from '@/lib/types';
import { D1Provider } from '@/lib/db/d1';
import { MarkdownProvider } from '@/lib/db/markdown';
import { PostgresProvider } from '@/lib/db/postgres';
import { TursoProvider } from '@/lib/db/turso';
import { SupabaseProvider } from '@/lib/db/supabase';
import { readEnv } from '@/lib/env';

export type DataSourceType =
  | 'markdown'
  | 'turso'
  | 'sqlite'
  | 'supabase'
  | 'postgres'
  | 'd1'
  | 'cloudflare-d1';

const providerCache = new Map<string, DataProvider>();

function resolveDataSource(): string {
  const raw =
    (typeof PUBLIC_DATA_SOURCE === 'string' && PUBLIC_DATA_SOURCE) ||
    readEnv('PUBLIC_DATA_SOURCE') ||
    'markdown';
  return String(raw).trim().toLowerCase();
}

export function getDataProvider(overrideSource?: string): DataProvider {
  const source = (overrideSource || resolveDataSource()).trim().toLowerCase();

  const cached = providerCache.get(source);
  if (cached) {
    return cached;
  }

  let provider: DataProvider;

  switch (source) {
    case 'turso':
    case 'sqlite':
      provider = new TursoProvider();
      break;
    case 'd1':
    case 'cloudflare-d1':
    case 'cloudflare_d1':
      provider = new D1Provider();
      break;
    case 'supabase':
      provider = new SupabaseProvider();
      break;
    case 'postgres':
    case 'postgresql':
    case 'pg':
      provider = new PostgresProvider();
      break;
    case 'markdown':
    case 'md':
    case '':
      // PRIVATE_MARKDOWN_ARTICLES_DIR or per-locale markdownArticlesDir from config
      provider = new MarkdownProvider();
      break;
    default:
      throw new Error(`Неподдерживаемый PUBLIC_DATA_SOURCE: "${source}"`);
  }

  providerCache.set(source, provider);
  return provider;
}

export * from '@/lib/types';
export { D1Provider } from '@/lib/db/d1';
export { MarkdownProvider } from '@/lib/db/markdown';
export { PostgresProvider } from '@/lib/db/postgres';
export { TursoProvider } from '@/lib/db/turso';
export { SupabaseProvider } from '@/lib/db/supabase';
