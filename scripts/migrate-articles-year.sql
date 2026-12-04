-- =============================================================================
-- Astro Herald — add articles.year for archive listings (existing D1 / SQLite)
-- =============================================================================
-- Fresh installs get `year` from schema.d1.sql / schema.sqlite.sql.
-- Existing D1 example:
--   npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
--
-- NOTE: Do NOT bulk UPDATE the whole corpus here — D1 hits CPU / "overloaded"
-- limits on large tables. After applying this file, run:
--   PUBLIC_DATA_SOURCE=d1 npm run migrate
-- Archive works without a full backfill (published_at fallback). Upserts set
-- `year`. Paced backfill (recommended for D1):
--   PUBLIC_DATA_SOURCE=d1 npm run backfill:year
-- =============================================================================

ALTER TABLE articles ADD COLUMN year INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_articles_year ON articles(year DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_year ON articles(language, year DESC);
