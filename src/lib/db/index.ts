import '@/lib/registerAstroEnv';
import { PUBLIC_DATA_SOURCE } from 'astro:env/server';
import type { DataProvider } from '@/lib/types';
import { D1Provider } from '@/lib/db/d1';
import { MarkdownProvider } from '@/lib/db/markdown';
import { PostgresProvider } from '@/lib/db/postgres';
import { ResilientDataProvider } from '@/lib/db/resilientProvider';
import { TursoProvider } from '@/lib/db/turso';
import { SupabaseProvider } from '@/lib/db/supabase';
import { markDbDegraded } from '@/lib/dbHealth';
import { readEnv } from '@/lib/env';

export type DataSourceType =
  'markdown' | 'turso' | 'sqlite' | 'supabase' | 'postgres' | 'd1' | 'cloudflare-d1';

const providerCache = new Map<string, DataProvider>();

function resolveDataSource(): string {
  const raw =
    (typeof PUBLIC_DATA_SOURCE === 'string' && PUBLIC_DATA_SOURCE) ||
    readEnv('PUBLIC_DATA_SOURCE') ||
    'markdown';
  return String(raw).trim().toLowerCase();
}

function createMarkdownFallback(source: string): DataProvider | null {
  if (source === 'markdown' || source === 'md' || source === '') return null;
  try {
    return new MarkdownProvider();
  } catch (error) {
    console.warn('[db] markdown fallback unavailable:', error);
    return null;
  }
}

function createPrimaryProvider(source: string): DataProvider {
  switch (source) {
    case 'turso':
    case 'sqlite':
      return new TursoProvider();
    case 'd1':
    case 'cloudflare-d1':
    case 'cloudflare_d1':
      return new D1Provider();
    case 'supabase':
      return new SupabaseProvider();
    case 'postgres':
    case 'postgresql':
    case 'pg':
      return new PostgresProvider();
    case 'markdown':
    case 'md':
    case '':
      // PRIVATE_MARKDOWN_ARTICLES_DIR or per-locale markdownArticlesDir from config
      return new MarkdownProvider();
    default:
      throw new Error(`Неподдерживаемый PUBLIC_DATA_SOURCE: "${source}"`);
  }
}

export function getDataProvider(overrideSource?: string): DataProvider {
  const source = (overrideSource || resolveDataSource()).trim().toLowerCase();

  const cached = providerCache.get(source);
  if (cached) {
    return cached;
  }

  const fallback = createMarkdownFallback(source);
  let provider: DataProvider;

  try {
    provider = createPrimaryProvider(source);
  } catch (error) {
    // Misconfigured/unavailable primary — still serve pages via markdown or empty results.
    markDbDegraded(error);
    if (!fallback) throw error;
    provider = fallback;
  }

  // Absorb D1/Postgres/… outages so SSR pages still render (empty + banner).
  const resilient = new ResilientDataProvider(
    provider,
    fallback && provider !== fallback ? fallback : null
  );
  providerCache.set(source, resilient);
  return resilient;
}

export * from '@/lib/types';
export { D1Provider } from '@/lib/db/d1';
export { MarkdownProvider } from '@/lib/db/markdown';
export { PostgresProvider } from '@/lib/db/postgres';
export { TursoProvider } from '@/lib/db/turso';
export { SupabaseProvider } from '@/lib/db/supabase';
