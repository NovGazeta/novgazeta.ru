-- =============================================================================
-- Astro Herald — add articles.year for archive listings (existing D1 / SQLite)
-- =============================================================================
-- Fresh installs get `year` from schema.d1.sql / schema.sqlite.sql.
-- Existing D1 example:
--   npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-year.sql
-- Or rely on `npm run migrate` (ensureArticlesYearColumn + per-article upsert).
-- =============================================================================

ALTER TABLE articles ADD COLUMN year INTEGER NOT NULL DEFAULT 0;

UPDATE articles
SET year = CAST(strftime('%Y', published_at) AS INTEGER)
WHERE year = 0 OR year IS NULL;

CREATE INDEX IF NOT EXISTS idx_articles_year ON articles(year DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_year ON articles(language, year DESC);
