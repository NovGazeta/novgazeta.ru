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
  rubric_id TEXT NOT NULL REFERENCES rubrics(id) ON DELETE RESTRICT,
  genre TEXT NOT NULL DEFAULT '',
  cover_image TEXT,
  cover_caption TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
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
CREATE INDEX IF NOT EXISTS idx_articles_rubric_id ON articles(rubric_id);
CREATE INDEX IF NOT EXISTS idx_article_authors_author_id ON article_authors(author_id);
CREATE INDEX IF NOT EXISTS idx_article_tags_tag_id ON article_tags(tag_id);
CREATE INDEX IF NOT EXISTS idx_rubrics_language ON rubrics(language);
CREATE INDEX IF NOT EXISTS idx_authors_language ON authors(language);
CREATE INDEX IF NOT EXISTS idx_tags_language ON tags(language);
