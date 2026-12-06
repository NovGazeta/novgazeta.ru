-- =============================================================================
-- Astro Herald — add FTS5 search index to an existing D1 / SQLite database
-- =============================================================================
-- Fresh installs already get this from schema.d1.sql / schema.sqlite.sql.
-- Existing D1 example:
--   npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/migrate-d1-fts.sql
--
-- NOTE: Do NOT bulk INSERT…SELECT the whole corpus here — D1 hits CPU time limits
-- on large `plain_text` backfills. After applying this file, run:
--   PUBLIC_DATA_SOURCE=d1 npm run migrate
-- (or migrate:skip). The migrate script backfills articles_fts in small batches.
--
-- Triggers append search_meta into the FTS plain_text field (authors/tags/rubric).
-- Ensure search_meta exists first: scripts/migrate-articles-service-fields.sql
-- =============================================================================

CREATE VIRTUAL TABLE IF NOT EXISTS articles_fts USING fts5(
  article_id UNINDEXED,
  language UNINDEXED,
  title,
  subtitle,
  genre,
  plain_text,
  tokenize = 'unicode61 remove_diacritics 2'
);

DROP TRIGGER IF EXISTS articles_fts_ai;
DROP TRIGGER IF EXISTS articles_fts_ad;
DROP TRIGGER IF EXISTS articles_fts_au;

CREATE TRIGGER articles_fts_ai AFTER INSERT ON articles BEGIN
  INSERT INTO articles_fts(article_id, language, title, subtitle, genre, plain_text)
  VALUES (
    new.id,
    new.language,
    new.title,
    new.subtitle,
    new.genre,
    new.plain_text || ' ' || COALESCE(new.search_meta, '')
  );
END;

CREATE TRIGGER articles_fts_ad AFTER DELETE ON articles BEGIN
  DELETE FROM articles_fts WHERE article_id = old.id;
END;

CREATE TRIGGER articles_fts_au AFTER UPDATE ON articles BEGIN
  DELETE FROM articles_fts WHERE article_id = old.id;
  INSERT INTO articles_fts(article_id, language, title, subtitle, genre, plain_text)
  VALUES (
    new.id,
    new.language,
    new.title,
    new.subtitle,
    new.genre,
    new.plain_text || ' ' || COALESCE(new.search_meta, '')
  );
END;
