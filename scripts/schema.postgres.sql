-- =============================================================================
-- Astro Herald — Postgres schema (standalone / self-hosted)
-- Tuned for 100k+ articles: FTS (GIN), composite feed/archive indexes,
-- truncated body in search_vector, btree_gin(language, search_vector).
-- =============================================================================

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
  published_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ,
  -- Denormalized from published_at (UTC) — set at migrate/upsert.
  year INTEGER NOT NULL DEFAULT 0,
  month INTEGER NOT NULL DEFAULT 0,
  ym INTEGER NOT NULL DEFAULT 0,
  reading_minutes INTEGER NOT NULL DEFAULT 0,
  -- Rubric + authors + tags (+ genre) for FTS without JOINs.
  search_meta TEXT NOT NULL DEFAULT '',
  rubric_id TEXT REFERENCES rubrics(id) ON DELETE SET NULL,
  genre TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  cover_caption TEXT,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  -- false = published, true = draft (hidden from public queries).
  draft BOOLEAN NOT NULL DEFAULT FALSE,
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

-- Upgrade older installs that predate denormalized calendar / service columns.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS year INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS month INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS ym INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS reading_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS search_meta TEXT NOT NULL DEFAULT '';
ALTER TABLE articles ADD COLUMN IF NOT EXISTS draft BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE articles
SET
  year = COALESCE(EXTRACT(YEAR FROM published_at AT TIME ZONE 'UTC')::int, 0),
  month = COALESCE(EXTRACT(MONTH FROM published_at AT TIME ZONE 'UTC')::int, 0),
  ym = (
    COALESCE(EXTRACT(YEAR FROM published_at AT TIME ZONE 'UTC')::int, 0) * 100
    + COALESCE(EXTRACT(MONTH FROM published_at AT TIME ZONE 'UTC')::int, 0)
  )
WHERE year = 0 OR month = 0 OR ym = 0;

-- ---------------------------------------------------------------------------
-- Feed / filter indexes (equality columns leftmost)
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_articles_published_at_desc
  ON articles (published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_language_published_desc
  ON articles (language, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_year_desc
  ON articles (year DESC)
  WHERE year > 0;

CREATE INDEX IF NOT EXISTS idx_articles_language_year_published_desc
  ON articles (language, year DESC, published_at DESC)
  WHERE year > 0;

CREATE INDEX IF NOT EXISTS idx_articles_language_ym_desc
  ON articles (language, ym DESC)
  WHERE ym > 0;

CREATE INDEX IF NOT EXISTS idx_articles_language_year_month_published_desc
  ON articles (language, year DESC, month DESC, published_at DESC)
  WHERE year > 0;

CREATE INDEX IF NOT EXISTS idx_articles_rubric_language_published_desc
  ON articles (rubric_id, language, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_rubric_published_desc
  ON articles (rubric_id, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_article_authors_author_id
  ON article_authors (author_id);

CREATE INDEX IF NOT EXISTS idx_article_authors_author_article
  ON article_authors (author_id, article_id);

CREATE INDEX IF NOT EXISTS idx_article_authors_article_pos
  ON article_authors (article_id, position ASC);

CREATE INDEX IF NOT EXISTS idx_article_tags_tag_id
  ON article_tags (tag_id);

CREATE INDEX IF NOT EXISTS idx_article_tags_tag_article
  ON article_tags (tag_id, article_id);

CREATE INDEX IF NOT EXISTS idx_rubrics_language
  ON rubrics (language);

CREATE INDEX IF NOT EXISTS idx_authors_language
  ON authors (language);

CREATE INDEX IF NOT EXISTS idx_tags_language
  ON tags (language);

CREATE INDEX IF NOT EXISTS idx_rubrics_language_slug
  ON rubrics (language, slug);

CREATE INDEX IF NOT EXISTS idx_authors_language_slug
  ON authors (language, slug);

CREATE INDEX IF NOT EXISTS idx_tags_language_slug
  ON tags (language, slug);

-- ---------------------------------------------------------------------------
-- Trigram indexes (short fields / dictionary names; NOT plain_text)
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_articles_title_trgm
  ON articles USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_articles_subtitle_trgm
  ON articles USING gin (subtitle gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_articles_genre_trgm
  ON articles USING gin (genre gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_rubrics_name_trgm
  ON rubrics USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_authors_name_trgm
  ON authors USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_tags_name_trgm
  ON tags USING gin (name gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- Full-text search
-- ---------------------------------------------------------------------------
-- Config `simple`: mixed ru/en without stemming mismatch.
-- Body capped at 20k chars so the GIN index stays tractable at 100k+ rows.
-- btree_gin enables (language, search_vector) for locale-scoped search.

CREATE EXTENSION IF NOT EXISTS btree_gin;

-- Fresh installs only. Existing DBs with unbounded search_vector: run
-- scripts/migrate-pg-scale.sql once (drops + recreates truncated FTS).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'articles'
      AND column_name = 'search_vector'
  ) THEN
    ALTER TABLE articles
      ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce(title, '')), 'A')
        || setweight(to_tsvector('simple', coalesce(subtitle, '')), 'B')
        || setweight(to_tsvector('simple', coalesce(genre, '')), 'C')
        || setweight(to_tsvector('simple', coalesce(search_meta, '')), 'B')
        || setweight(to_tsvector('simple', left(coalesce(plain_text, ''), 20000)), 'D')
      ) STORED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_articles_search_vector
  ON articles USING gin (search_vector);

CREATE INDEX IF NOT EXISTS idx_articles_language_search_vector
  ON articles USING gin (language, search_vector);

CREATE INDEX IF NOT EXISTS idx_authors_name_fts
  ON authors USING gin (to_tsvector('simple', coalesce(name, '')));

CREATE INDEX IF NOT EXISTS idx_tags_name_fts
  ON tags USING gin (to_tsvector('simple', coalesce(name, '')));

CREATE INDEX IF NOT EXISTS idx_rubrics_name_fts
  ON rubrics USING gin (to_tsvector('simple', coalesce(name, '')));
