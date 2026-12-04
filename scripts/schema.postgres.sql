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
  -- UTC calendar year of published_at — denormalized for archive listings.
  year INTEGER NOT NULL DEFAULT 0,
  rubric_id TEXT REFERENCES rubrics(id) ON DELETE SET NULL,
  genre TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  cover_caption TEXT,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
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

CREATE INDEX IF NOT EXISTS idx_articles_published_at_desc
  ON articles (published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_year_desc
  ON articles (year DESC);

CREATE INDEX IF NOT EXISTS idx_articles_language_year_desc
  ON articles (language, year DESC);

CREATE INDEX IF NOT EXISTS idx_articles_rubric_published_desc
  ON articles (rubric_id, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_article_authors_author_id
  ON article_authors (author_id);

CREATE INDEX IF NOT EXISTS idx_article_authors_article_pos
  ON article_authors (article_id, position ASC);

CREATE INDEX IF NOT EXISTS idx_article_tags_tag_id
  ON article_tags (tag_id);

CREATE INDEX IF NOT EXISTS idx_rubrics_language
  ON rubrics (language);

CREATE INDEX IF NOT EXISTS idx_authors_language
  ON authors (language);

CREATE INDEX IF NOT EXISTS idx_tags_language
  ON tags (language);

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_articles_title_trgm
  ON articles USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_articles_subtitle_trgm
  ON articles USING gin (subtitle gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_articles_genre_trgm
  ON articles USING gin (genre gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_rubrics_name_trgm
  ON rubrics USING gin (name gin_trgm_ops);
