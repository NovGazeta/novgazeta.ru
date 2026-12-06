-- =============================================================================
-- Astro Herald — Cloudflare D1 schema (SQLite)
-- =============================================================================
-- Apply once (remote example):
--   npx wrangler d1 execute <DATABASE_NAME> --remote --file=./scripts/schema.d1.sql
-- Or paste into the D1 console in the Cloudflare dashboard.
-- Same shape as scripts/schema.sqlite.sql (Turso/local SQLite).
-- =============================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rubrics (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  slug TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  plain_text TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL,
  updated_at TEXT,
  -- Denormalized from published_at (UTC) — set at migrate/upsert.
  year INTEGER NOT NULL DEFAULT 0,
  month INTEGER NOT NULL DEFAULT 0,
  ym INTEGER NOT NULL DEFAULT 0,
  reading_minutes INTEGER NOT NULL DEFAULT 0,
  -- Rubric + authors + tags (+ genre) appended into FTS via triggers.
  search_meta TEXT NOT NULL DEFAULT '',
  rubric_id TEXT NOT NULL REFERENCES rubrics(id) ON DELETE RESTRICT,
  genre TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  cover_caption TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  -- 0 = published, 1 = draft (hidden from public queries).
  draft INTEGER NOT NULL DEFAULT 0,
  UNIQUE (language, slug)
);

CREATE TABLE IF NOT EXISTS article_authors (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, author_id)
);

CREATE TABLE IF NOT EXISTS article_tags (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (article_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_articles_published_at ON articles(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_published ON articles(language, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_year ON articles(year DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_year ON articles(language, year DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_ym ON articles(language, ym DESC);
CREATE INDEX IF NOT EXISTS idx_articles_language_year_month ON articles(language, year DESC, month DESC);
CREATE INDEX IF NOT EXISTS idx_articles_rubric_id ON articles(rubric_id);
CREATE INDEX IF NOT EXISTS idx_article_authors_author_id ON article_authors(author_id);
CREATE INDEX IF NOT EXISTS idx_article_tags_tag_id ON article_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_rubrics_language ON rubrics(language);
CREATE INDEX IF NOT EXISTS idx_authors_language ON authors(language);
CREATE INDEX IF NOT EXISTS idx_tags_language ON tags(language);

-- Full-text index for search (avoids LIKE '%…%' scans on plain_text at scale).
-- Existing DBs: also apply scripts/migrate-d1-fts.sql and scripts/migrate-articles-year.sql
CREATE VIRTUAL TABLE IF NOT EXISTS articles_fts USING fts5(
  article_id UNINDEXED,
  language UNINDEXED,
  title,
  subtitle,
  genre,
  plain_text,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS articles_fts_ai AFTER INSERT ON articles BEGIN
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

CREATE TRIGGER IF NOT EXISTS articles_fts_ad AFTER DELETE ON articles BEGIN
  DELETE FROM articles_fts WHERE article_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS articles_fts_au AFTER UPDATE ON articles BEGIN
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
