/**
 * Paced `articles.year` backfill for SQLite / D1 / Turso.
 * Used by `scripts/migrate.ts` and `scripts/backfill-articles-year.ts`.
 */
import type { SqliteDb } from '../src/lib/db/sqliteTypes';

/** D1: never UPDATE the whole corpus in one statement (CPU / overload limits). */
export const YEAR_BACKFILL_PAGE_SIZE = 40;
/** Pause between successful year-backfill pages (D1 REST rate / resource window). */
export const YEAR_BACKFILL_PAGE_DELAY_MS = 400;
export const YEAR_BACKFILL_MAX_RETRIES = 6;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shouldLogProgress(index: number, total: number, step = 50): boolean {
  if (total <= 50) return true;
  return index === 1 || index === total || index % step === 0;
}

function formatProgressPrefix(current: number, total: number): string {
  const pct = total > 0 ? Math.round((current / total) * 100) : 100;
  return `[${current}/${total} · ${pct}%]`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isD1MigrateLabel(label: string): boolean {
  return /d1/i.test(label);
}

/**
 * Bulk backfill hammers D1 on large corpora.
 * Default: skip on D1 during migrate. Opt-in: `--backfill-year` / `MIGRATE_BACKFILL_YEAR=1`.
 * Dedicated CLI always forces backfill.
 */
export function shouldBackfillArticlesYear(label: string): boolean {
  if (process.argv.includes('--backfill-year')) return true;
  const envVal = (process.env.MIGRATE_BACKFILL_YEAR || '').trim().toLowerCase();
  if (envVal === '0' || envVal === 'false' || envVal === 'no') return false;
  if (envVal === '1' || envVal === 'true' || envVal === 'yes') return true;
  return !isD1MigrateLabel(label);
}

export function isD1TransientError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return (
    message.includes('cpu time limit') ||
    message.includes('overloaded') ||
    message.includes('too many resources') ||
    message.includes('code was updated') ||
    message.includes('network connection lost') ||
    message.includes('d1_error') ||
    message.includes('429') ||
    message.includes('rate limit')
  );
}

export async function withD1Retry<T>(
  label: string,
  op: string,
  run: () => Promise<T>,
  maxRetries = YEAR_BACKFILL_MAX_RETRIES
): Promise<T> {
  let attempt = 0;
  let delayMs = 1500;
  for (;;) {
    try {
      return await run();
    } catch (error) {
      attempt += 1;
      if (!isD1TransientError(error) || attempt > maxRetries) throw error;
      console.warn(
        `[${label}] ${op}: ${errorMessage(error)} — retry ${attempt}/${maxRetries} in ${delayMs}ms`
      );
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, 20000);
    }
  }
}

/** Auto-retry transient D1 overload/CPU errors on every execute/batch. */
export function wrapSqliteDbWithD1Retry(db: SqliteDb, label: string): SqliteDb {
  return {
    execute: (stmt) => withD1Retry(label, 'query', () => db.execute(stmt), 8),
    batch:
      typeof db.batch === 'function'
        ? (stmts) => withD1Retry(label, 'batch', () => db.batch!(stmts), 8)
        : undefined,
  };
}

async function backfillArticlesYearPage(db: SqliteDb, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  // One statement per page — far cheaper than N single-row UPDATEs in a batch.
  const placeholders = ids.map(() => '?').join(', ');
  try {
    await db.execute({
      sql: `
        UPDATE articles
        SET year = COALESCE(CAST(strftime('%Y', published_at) AS INTEGER), 0)
        WHERE id IN (${placeholders})
      `,
      args: ids,
    });
  } catch (error) {
    if (!isD1TransientError(error) || ids.length === 1) throw error;
    const mid = Math.ceil(ids.length / 2);
    await backfillArticlesYearPage(db, ids.slice(0, mid));
    await sleep(YEAR_BACKFILL_PAGE_DELAY_MS);
    await backfillArticlesYearPage(db, ids.slice(mid));
  }
}

export type EnsureArticlesYearOptions = {
  /** Always run paced backfill (CLI). Default: follow shouldBackfillArticlesYear(label). */
  forceBackfill?: boolean;
  /**
   * When true (migrate path), cool down before dictionary sync after overload / on D1.
   * CLI sets false.
   */
  forMigrateContinuation?: boolean;
};

/** Add/backfill `articles.year` on older SQLite/D1 databases (chunked + paced for D1). */
export async function ensureArticlesYearColumn(
  db: SqliteDb,
  label: string,
  options: EnsureArticlesYearOptions = {}
): Promise<void> {
  const forceBackfill = options.forceBackfill === true;
  const forMigrateContinuation = options.forMigrateContinuation === true;

  try {
    await db.execute('ALTER TABLE articles ADD COLUMN year INTEGER NOT NULL DEFAULT 0');
    console.log(`[${label}] Added articles.year column`);
  } catch {
    // Column already exists.
  }

  let hitTransient = false;
  const doBackfill = forceBackfill || shouldBackfillArticlesYear(label);

  if (!doBackfill) {
    console.log(
      `[${label}] Skipping bulk articles.year backfill — archive uses published_at fallback; ` +
        `article upserts set year. Opt-in: npm run backfill:year`
    );
  } else {
    try {
      const pendingRes = await withD1Retry(label, 'year pending count', () =>
        db.execute(`
          SELECT COUNT(*) AS total
          FROM articles
          WHERE year IS NULL OR year = 0
        `)
      );
      const pendingTotal = Number(pendingRes.rows[0]?.total ?? 0);
      if (pendingTotal === 0) {
        console.log(`[${label}] articles.year already backfilled — skip`);
      } else {
        console.log(
          `[${label}] articles.year backfill: ${pendingTotal} rows (chunks of ${YEAR_BACKFILL_PAGE_SIZE}, ${YEAR_BACKFILL_PAGE_DELAY_MS}ms pace)`
        );

        // Keyset scan so corrupt published_at (year stays 0) cannot loop forever.
        // Indexes are created AFTER backfill so each UPDATE does not maintain year indexes.
        let done = 0;
        let afterId = '';
        for (;;) {
          const page = await withD1Retry(label, 'year backfill select', () =>
            afterId === ''
              ? db.execute({
                  sql: `
                    SELECT id
                    FROM articles
                    WHERE year IS NULL OR year = 0
                    ORDER BY id
                    LIMIT ?
                  `,
                  args: [YEAR_BACKFILL_PAGE_SIZE],
                })
              : db.execute({
                  sql: `
                    SELECT id
                    FROM articles
                    WHERE (year IS NULL OR year = 0) AND id > ?
                    ORDER BY id
                    LIMIT ?
                  `,
                  args: [afterId, YEAR_BACKFILL_PAGE_SIZE],
                })
          );
          if (!page.rows.length) break;

          const ids = page.rows.map((row) => String(row.id));
          await withD1Retry(label, 'year backfill update', () =>
            backfillArticlesYearPage(db, ids)
          );
          afterId = ids[ids.length - 1];
          done += ids.length;

          if (shouldLogProgress(done, pendingTotal, 500) || done >= pendingTotal) {
            console.log(
              `${formatProgressPrefix(Math.min(done, pendingTotal), pendingTotal)} [${label}] year backfill`
            );
          }

          await sleep(YEAR_BACKFILL_PAGE_DELAY_MS);
        }

        console.log(`[${label}] articles.year backfill done (${done} rows)`);
        if (forMigrateContinuation && done >= 1000) {
          console.log(`[${label}] Waiting 8s after large year backfill before continuing…`);
          await sleep(8000);
        }
      }
    } catch (error) {
      hitTransient = isD1TransientError(error);
      console.warn(`[${label}] articles.year backfill skipped: ${errorMessage(error)}`);
      if (forceBackfill) throw error instanceof Error ? error : new Error(errorMessage(error));
    }
  }

  try {
    await withD1Retry(label, 'year indexes', async () => {
      await db.execute('CREATE INDEX IF NOT EXISTS idx_articles_year ON articles(year DESC)');
      await db.execute(
        'CREATE INDEX IF NOT EXISTS idx_articles_language_year ON articles(language, year DESC)'
      );
    });
  } catch (error) {
    hitTransient = hitTransient || isD1TransientError(error);
    console.warn(`[${label}] articles.year indexes skipped: ${errorMessage(error)}`);
    if (forceBackfill && !doBackfill) {
      throw error instanceof Error ? error : new Error(errorMessage(error));
    }
  }

  if (!forMigrateContinuation) return;

  // Let D1's 10s resource window cool down before dictionary/article writes.
  if (hitTransient) {
    console.warn(`[${label}] Waiting 12s after D1 overload before continuing migrate…`);
    await sleep(12000);
  } else if (isD1MigrateLabel(label)) {
    console.log(`[${label}] Waiting 3s before dictionary sync…`);
    await sleep(3000);
  }
}

/** Postgres / Supabase (direct) year column + backfill. */
export async function ensurePostgresArticlesYear(client: {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}): Promise<void> {
  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS year INTEGER NOT NULL DEFAULT 0`
  );
  await client.query(`
    UPDATE articles
    SET year = COALESCE(EXTRACT(YEAR FROM published_at AT TIME ZONE 'UTC')::int, 0)
    WHERE year = 0
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_articles_year_desc ON articles (year DESC)`);
  await client.query(
    `CREATE INDEX IF NOT EXISTS idx_articles_language_year_desc ON articles (language, year DESC)`
  );
  console.log('[PostgreSQL] articles.year column, backfill, and indexes ensured');
}
