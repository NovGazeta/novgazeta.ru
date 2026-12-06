-- =============================================================================
-- Astro Herald — denormalized article service fields (existing D1 / SQLite)
-- =============================================================================
-- Fresh installs get these from schema.d1.sql / schema.sqlite.sql.
-- Existing D1 example:
--   npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-service-fields.sql
--
-- Columns:
--   month           UTC month 1–12
--   ym              YYYYMM (e.g. 202308) for compact year+month filters
--   reading_minutes estimated reading time (set on upsert)
--   search_meta     rubric + authors + tags (+ genre) for FTS without JOINs
--
-- Do NOT bulk UPDATE the whole corpus on D1 (CPU / overload). After DDL:
--   PUBLIC_DATA_SOURCE=d1 npm run migrate
-- Upserts fill the new columns. For Postgres/Supabase calendar backfill + FTS
-- rebuild, prefer scripts/migrate-pg-scale.sql.
-- =============================================================================

ALTER TABLE articles ADD COLUMN month INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN ym INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN reading_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN search_meta TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_articles_language_ym ON articles(language, ym DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_year_month ON articles(language, year DESC, month DESC);
