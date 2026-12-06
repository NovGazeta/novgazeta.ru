/**
 * Paced `articles.year` backfill for SQLite / D1 / Turso.
 * Used by `scripts/migrate.ts` and `scripts/backfill-articles-year.ts`.
 */
import type { SqliteDb } from '../src/lib/db/sqliteTypes';

/** Non-D1 defaults (local Turso / file SQLite can go faster). */
export const YEAR_BACKFILL_PAGE_SIZE = 80;
export const YEAR_BACKFILL_PAGE_DELAY_MS = 50;
/** D1 REST: stay well under the 10s resource window. */
export const YEAR_BACKFILL_D1_PAGE_SIZE = 15;
export const YEAR_BACKFILL_D1_PAGE_DELAY_MS = 1200;
/** Fast skip when a PK page has no year=0 rows (no UPDATE issued). */
export const YEAR_BACKFILL_D1_SKIP_DELAY_MS = 150;
/** After overload: one-shot wait, then resume at this write pace (not stuck at 12s forever). */
export const YEAR_BACKFILL_D1_OVERLOAD_COOLDOWN_MS = 12000;
export const YEAR_BACKFILL_D1_POST_OVERLOAD_PAGE_DELAY_MS = 2500;
export const YEAR_BACKFILL_MAX_RETRIES = 8;
/** Successful pages before gently recovering chunk size / delay. */
export const YEAR_BACKFILL_D1_RECOVER_AFTER_PAGES = 30;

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

function isD1OverloadError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return (
    message.includes('overloaded') ||
    message.includes('too many resources') ||
    message.includes('rate limit') ||
    message.includes('429')
  );
}

export async function withD1Retry<T>(
  label: string,
  op: string,
  run: () => Promise<T>,
  maxRetries = YEAR_BACKFILL_MAX_RETRIES
): Promise<T> {
  let attempt = 0;
  let delayMs = 2000;
  for (;;) {
    try {
      return await run();
    } catch (error) {
      attempt += 1;
      if (!isD1TransientError(error) || attempt > maxRetries) throw error;
      // Overload window is ~10s — retrying sooner just burns the quota again.
      if (isD1OverloadError(error)) {
        delayMs = Math.max(delayMs, YEAR_BACKFILL_D1_OVERLOAD_COOLDOWN_MS);
      }
      console.warn(
        `[${label}] ${op}: ${errorMessage(error)} — retry ${attempt}/${maxRetries} in ${delayMs}ms`
      );
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, 30000);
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

async function backfillArticlesYearPage(
  db: SqliteDb,
  ids: string[],
  pageDelayMs: number,
  /** Extra pause between halved retries (D1 overload window; short for local SQLite). */
  splitDelayMs: number
): Promise<void> {
  if (ids.length === 0) return;
  // One statement per page — far cheaper than N single-row UPDATEs in a batch.
  const placeholders = ids.map(() => '?').join(', ');
  try {
    await db.execute({
      sql: `
        UPDATE articles
        SET year = COALESCE(CAST(strftime('%Y', published_at) AS INTEGER), 0)
        WHERE id IN (${placeholders})
          AND (year IS NULL OR year = 0)
      `,
      args: ids,
    });
  } catch (error) {
    if (!isD1TransientError(error) || ids.length === 1) throw error;
    const mid = Math.ceil(ids.length / 2);
    await backfillArticlesYearPage(db, ids.slice(0, mid), pageDelayMs, splitDelayMs);
    await sleep(Math.max(pageDelayMs, splitDelayMs));
    await backfillArticlesYearPage(db, ids.slice(mid), pageDelayMs, splitDelayMs);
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
  const d1 = isD1MigrateLabel(label);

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
    let pageSize = d1 ? YEAR_BACKFILL_D1_PAGE_SIZE : YEAR_BACKFILL_PAGE_SIZE;
    let pageDelayMs = d1 ? YEAR_BACKFILL_D1_PAGE_DELAY_MS : YEAR_BACKFILL_PAGE_DELAY_MS;

    try {
      // Avoid COUNT(*) WHERE year=0 on D1 (full scan burns the resource window up front).
      let pendingTotal = 0;
      if (!d1) {
        const pendingRes = await db.execute(`
          SELECT COUNT(*) AS total
          FROM articles
          WHERE year IS NULL OR year = 0
        `);
        pendingTotal = Number(pendingRes.rows[0]?.total ?? 0);
        if (pendingTotal === 0) {
          console.log(`[${label}] articles.year already backfilled — skip`);
        }
      } else {
        const totalRes = await withD1Retry(label, 'year article count', () =>
          db.execute('SELECT COUNT(*) AS total FROM articles')
        );
        pendingTotal = Number(totalRes.rows[0]?.total ?? 0);
        console.log(
          `[${label}] articles.year backfill over ~${pendingTotal} rows ` +
            `(chunks of ${pageSize}, ${pageDelayMs}ms pace; PK scan — skips rows already filled)`
        );
        // Let the count query clear the resource window before writes.
        await sleep(YEAR_BACKFILL_D1_OVERLOAD_COOLDOWN_MS);
      }

      if (!d1 && pendingTotal === 0) {
        // already logged skip
      } else {
        if (!d1) {
          console.log(
            `[${label}] articles.year backfill: ${pendingTotal} rows (chunks of ${pageSize}, ${pageDelayMs}ms pace)`
          );
        }

        // PK keyset scan (cheap). Filter year=0 in UPDATE so we do not re-scan an unindexed year.
        let done = 0;
        let updated = 0;
        let afterId = '';
        let pages = 0;
        let consecutiveFailures = 0;
        let consecutiveSuccesses = 0;
        const basePageSize = pageSize;
        const basePageDelayMs = pageDelayMs;
        const splitDelayMs = d1 ? YEAR_BACKFILL_D1_OVERLOAD_COOLDOWN_MS / 2 : pageDelayMs;
        const overloadCooldownDownMs = d1
          ? YEAR_BACKFILL_D1_OVERLOAD_COOLDOWN_MS
          : Math.max(pageDelayMs * 2, 200);

        for (;;) {
          try {
            const page =
              afterId === ''
                ? await db.execute({
                    sql: `
                      SELECT id, year
                      FROM articles
                      ORDER BY id
                      LIMIT ?
                    `,
                    args: [pageSize],
                  })
                : await db.execute({
                    sql: `
                      SELECT id, year
                      FROM articles
                      WHERE id > ?
                      ORDER BY id
                      LIMIT ?
                    `,
                    args: [afterId, pageSize],
                  });

            if (!page.rows.length) break;

            const pendingIds = page.rows
              .filter((row) => {
                const year = Number(row.year ?? 0);
                return !Number.isFinite(year) || year === 0;
              })
              .map((row) => String(row.id));

            if (pendingIds.length > 0) {
              await backfillArticlesYearPage(db, pendingIds, pageDelayMs, splitDelayMs);
              updated += pendingIds.length;
            }

            afterId = String(page.rows[page.rows.length - 1].id);
            done += page.rows.length;
            pages += 1;
            consecutiveFailures = 0;
            // Only write pages count toward pace recovery — skip bursts must not re-accelerate early.
            if (pendingIds.length > 0) {
              consecutiveSuccesses += 1;
            }

            // Gently recover after a clean stretch of writes (avoid staying stuck at 7/12s forever).
            if (
              d1 &&
              consecutiveSuccesses >= YEAR_BACKFILL_D1_RECOVER_AFTER_PAGES &&
              (pageSize < basePageSize || pageDelayMs > basePageDelayMs)
            ) {
              pageSize = Math.min(basePageSize, pageSize + 2);
              pageDelayMs = Math.max(basePageDelayMs, Math.floor(pageDelayMs * 0.85));
              consecutiveSuccesses = 0;
              console.log(
                `[${label}] recovering pace — chunks=${pageSize}, pace=${pageDelayMs}ms`
              );
            }

            // D1 pendingTotal is table size (scan progress via `done`).
            // Non-D1 pendingTotal is rows with year=0 (completion via `updated`).
            const progressCurrent = d1 ? done : updated;
            const progressTotal = Math.max(pendingTotal, progressCurrent, 1);
            const logStep = d1 ? (pendingIds.length === 0 ? 500 : 150) : 500;
            if (
              shouldLogProgress(progressCurrent, progressTotal, logStep) ||
              progressCurrent >= progressTotal ||
              (d1 && pages % 40 === 0)
            ) {
              console.log(
                `${formatProgressPrefix(Math.min(progressCurrent, progressTotal), progressTotal)} [${label}] year backfill (scanned ${done}, updated ${updated}, chunks=${pageSize})`
              );
            }

            // Skip pages (already filled) are cheap SELECTs — don't apply write pacing.
            const delayThisPage =
              pendingIds.length === 0
                ? d1
                  ? YEAR_BACKFILL_D1_SKIP_DELAY_MS
                  : 0
                : pageDelayMs;
            await sleep(delayThisPage);
          } catch (error) {
            if (!isD1TransientError(error)) throw error;
            consecutiveFailures += 1;
            consecutiveSuccesses = 0;
            hitTransient = true;
            if (consecutiveFailures > YEAR_BACKFILL_MAX_RETRIES) {
              throw error instanceof Error
                ? error
                : new Error(
                    `year backfill failed after ${YEAR_BACKFILL_MAX_RETRIES} consecutive transient errors: ${errorMessage(error)}`
                  );
            }
            pageSize = Math.max(5, Math.floor(pageSize / 2));
            // One-shot 12s cool-down, then resume at a moderate write pace — not 12s/page forever.
            pageDelayMs = d1
              ? Math.max(YEAR_BACKFILL_D1_POST_OVERLOAD_PAGE_DELAY_MS, basePageDelayMs)
              : Math.min(pageDelayMs * 2, 2000);
            console.warn(
              `[${label}] year backfill overload — retry ${consecutiveFailures}/${YEAR_BACKFILL_MAX_RETRIES}, ` +
                `chunks=${pageSize}, pace=${pageDelayMs}ms, cool-down ${overloadCooldownDownMs}ms`
            );
            await sleep(overloadCooldownDownMs);
          }
        }

        console.log(
          `[${label}] articles.year backfill done (scanned ${done}, updated ${updated})`
        );
        if (forMigrateContinuation && updated >= 1000) {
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
  } else if (d1) {
    // Schema apply already burned part of the 10s window — cool down before dict writes.
    console.log(`[${label}] Waiting 12s before dictionary sync…`);
    await sleep(12000);
  }
}

/** DDL-only service columns for SQLite/D1 (values filled on upsert / migrate). */
export async function ensureArticlesServiceColumns(
  db: SqliteDb,
  label: string
): Promise<void> {
  const columns: Array<{ name: string; ddl: string }> = [
    { name: 'month', ddl: 'ALTER TABLE articles ADD COLUMN month INTEGER NOT NULL DEFAULT 0' },
    { name: 'ym', ddl: 'ALTER TABLE articles ADD COLUMN ym INTEGER NOT NULL DEFAULT 0' },
    {
      name: 'reading_minutes',
      ddl: 'ALTER TABLE articles ADD COLUMN reading_minutes INTEGER NOT NULL DEFAULT 0',
    },
    {
      name: 'search_meta',
      ddl: "ALTER TABLE articles ADD COLUMN search_meta TEXT NOT NULL DEFAULT ''",
    },
    {
      name: 'draft',
      ddl: 'ALTER TABLE articles ADD COLUMN draft INTEGER NOT NULL DEFAULT 0',
    },
  ];
  for (const col of columns) {
    try {
      await db.execute(col.ddl);
      console.log(`[${label}] Added articles.${col.name} column`);
    } catch {
      // Column already exists.
    }
  }
  try {
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_articles_language_ym ON articles(language, ym DESC)'
    );
    await db.execute(
      'CREATE INDEX IF NOT EXISTS idx_articles_language_year_month ON articles(language, year DESC, month DESC)'
    );
  } catch (error) {
    console.warn(`[${label}] service-field indexes skipped:`, error);
  }
}

/** Postgres / Supabase (direct) denormalized calendar + service columns. */
export async function ensurePostgresArticlesYear(client: {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}): Promise<void> {
  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS year INTEGER NOT NULL DEFAULT 0`
  );
  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS month INTEGER NOT NULL DEFAULT 0`
  );
  await client.query(`ALTER TABLE articles ADD COLUMN IF NOT EXISTS ym INTEGER NOT NULL DEFAULT 0`);
  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS reading_minutes INTEGER NOT NULL DEFAULT 0`
  );
  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS search_meta TEXT NOT NULL DEFAULT ''`
  );
  await client.query(
    `ALTER TABLE articles ADD COLUMN IF NOT EXISTS draft BOOLEAN NOT NULL DEFAULT FALSE`
  );
  await client.query(`
    UPDATE articles
    SET
      year = COALESCE(EXTRACT(YEAR FROM published_at AT TIME ZONE 'UTC')::int, 0),
      month = COALESCE(EXTRACT(MONTH FROM published_at AT TIME ZONE 'UTC')::int, 0),
      ym = (
        COALESCE(EXTRACT(YEAR FROM published_at AT TIME ZONE 'UTC')::int, 0) * 100
        + COALESCE(EXTRACT(MONTH FROM published_at AT TIME ZONE 'UTC')::int, 0)
      )
    WHERE year = 0 OR month = 0 OR ym = 0
  `);
  await client.query(`CREATE INDEX IF NOT EXISTS idx_articles_year_desc ON articles (year DESC)`);
  await client.query(
    `CREATE INDEX IF NOT EXISTS idx_articles_language_year_desc ON articles (language, year DESC)`
  );
  await client.query(
    `CREATE INDEX IF NOT EXISTS idx_articles_language_ym_desc ON articles (language, ym DESC)`
  );
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_articles_language_year_month_published_desc
    ON articles (language, year DESC, month DESC, published_at DESC)
  `);
  console.log('[PostgreSQL] articles service columns (year/month/ym/…) ensured');
}
