-- =============================================================================
-- Astro Herald — add articles.draft for existing D1 / SQLite DBs
-- =============================================================================
-- Fresh installs get `draft` from schema.d1.sql / schema.sqlite.sql.
-- Existing D1 example:
--   npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-articles-draft.sql
--
-- Values: 0 = published (shown), 1 = draft (hidden from public queries).
-- After DDL, re-run migrate so upserts set `draft` from frontmatter.
--
-- Postgres / Supabase: use schema.postgres.sql / schema.supabase.sql ALTER
--   (`draft boolean not null default false`) or scripts/migrate-pg-scale.sql,
--   and re-apply search_articles / get_archive_years + RLS from schema.supabase.sql.
-- =============================================================================

ALTER TABLE articles ADD COLUMN draft INTEGER NOT NULL DEFAULT 0;
