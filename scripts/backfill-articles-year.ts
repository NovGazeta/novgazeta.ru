/**
 * Paced backfill of denormalized `articles.year` (archive listings).
 *
 * Usage:
 *   npm run backfill:year
 *   npm run backfill:year:env
 *   PUBLIC_DATA_SOURCE=d1 npm run backfill:year
 *   PUBLIC_DATA_SOURCE=turso npm run backfill:year
 *   PUBLIC_DATA_SOURCE=postgres npm run backfill:year
 *
 * D1: small chunks + delays (avoids CPU / "DB is overloaded" limits).
 * Does not migrate markdown content — only year column / indexes.
 */
import 'dotenv/config';
import { performance } from 'node:perf_hooks';
import { createClient as createLibsqlClient } from '@libsql/client';
import { Pool } from 'pg';
import { createD1Client } from '../src/lib/db/d1Client';
import type { SqliteDb, SqliteRow } from '../src/lib/db/sqliteTypes';
import { getEnvFlagPath, loadEnvFile } from '../src/lib/env';
import {
  ensureArticlesYearColumn,
  ensurePostgresArticlesYear,
} from './backfillArticlesYear';

loadEnvFile(getEnvFlagPath());

function wrapLibsqlAsSqliteDb(client: {
  execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: unknown[] }>;
  batch: (
    stmts: Array<string | { sql: string; args?: unknown[] }>,
    mode?: string
  ) => Promise<Array<{ rows: unknown[] }>>;
}): SqliteDb {
  return {
    async execute(stmt) {
      const result =
        typeof stmt === 'string'
          ? await client.execute(stmt)
          : await client.execute({ sql: stmt.sql, args: stmt.args ?? [] });
      return { rows: result.rows as SqliteRow[] };
    },
    async batch(stmts) {
      const prepared = stmts.map((stmt) =>
        typeof stmt === 'string' ? stmt : { sql: stmt.sql, args: stmt.args ?? [] }
      );
      const results = await client.batch(prepared, 'write');
      return results.map((result) => ({
        rows: result.rows as SqliteRow[],
      }));
    },
  };
}

async function backfillSqlite(label: string, db: SqliteDb): Promise<void> {
  await ensureArticlesYearColumn(db, label, {
    forceBackfill: true,
    forMigrateContinuation: false,
  });
}

async function main(): Promise<void> {
  const start = performance.now();
  const target = (process.env.PUBLIC_DATA_SOURCE || 'd1').toLowerCase();

  if (target === 'd1' || target === 'cloudflare-d1' || target === 'cloudflare_d1') {
    // No wrapSqliteDbWithD1Retry here — short retries inside the 10s overload window
    // make D1 worse. ensureArticlesYearColumn paces + cools down on overload.
    await backfillSqlite('Cloudflare D1', createD1Client());
  } else if (target === 'turso' || target === 'sqlite') {
    const url = process.env.PRIVATE_TURSO_DATABASE_URL?.trim() || 'file:./local.db';
    const authToken = process.env.PRIVATE_TURSO_AUTH_TOKEN?.trim();
    const db = wrapLibsqlAsSqliteDb(createLibsqlClient({ url, authToken }));
    console.log(`[Turso/SQLite] Клиент: ${url}`);
    await backfillSqlite('Turso/SQLite', db);
  } else if (target === 'postgres' || target === 'postgresql' || target === 'pg') {
    const connectionString = process.env.PRIVATE_DATABASE_URL?.trim();
    if (!connectionString) {
      throw new Error('PostgreSQL backfill requires PRIVATE_DATABASE_URL');
    }
    const pool = new Pool({ connectionString });
    const client = await pool.connect();
    try {
      await ensurePostgresArticlesYear({
        query: (sql, params) => client.query(sql, params as never),
      });
    } finally {
      client.release();
      await pool.end();
    }
  } else if (target === 'supabase') {
    throw new Error(
      'Supabase: re-run scripts/schema.supabase.sql in the SQL Editor ' +
        '(adds/backfills articles.year). Or set PUBLIC_DATA_SOURCE=postgres with PRIVATE_DATABASE_URL.'
    );
  } else if (target === 'markdown' || target === 'md') {
    throw new Error('Markdown provider has no SQL year column to backfill');
  } else {
    throw new Error(`Unsupported PUBLIC_DATA_SOURCE for year backfill: ${target}`);
  }

  const elapsed = ((performance.now() - start) / 1000).toFixed(2);
  console.log(`articles.year backfill (${target}) finished in ${elapsed}s`);
}

main().catch((err) => {
  console.error('articles.year backfill failed:', err);
  process.exit(1);
});
