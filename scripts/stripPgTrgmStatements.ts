/**
 * Drop only trigram GIN indexes / `pg_trgm` extension — keep FTS (`search_vector`) indexes.
 *
 * `\S+` after ON matches schema-qualified names like `public.articles` (`.` is not whitespace).
 */
export function stripPgTrgmStatements(sql: string): string {
  return sql
    .replace(/CREATE EXTENSION IF NOT EXISTS pg_trgm\s*;/gi, '')
    .replace(
      /CREATE INDEX IF NOT EXISTS\s+\S+\s+ON\s+\S+\s+USING\s+gin\s*\(\s*[^;]*?gin_trgm_ops\s*\)\s*;/gi,
      ''
    );
}
