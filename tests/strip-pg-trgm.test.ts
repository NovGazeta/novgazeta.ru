import { describe, expect, it } from 'vitest';
import { stripPgTrgmStatements } from '../scripts/stripPgTrgmStatements';

describe('stripPgTrgmStatements', () => {
  it('strips unqualified and schema-qualified trigram indexes', () => {
    const sql = `
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_articles_title_trgm
  ON articles USING gin (title gin_trgm_ops);
create index if not exists idx_articles_subtitle_trgm
  on public.articles using gin (subtitle gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_articles_search_vector
  ON articles USING gin (search_vector);
CREATE INDEX IF NOT EXISTS idx_authors_name_fts
  ON public.authors USING gin (to_tsvector('simple', coalesce(name, '')));
`;
    const out = stripPgTrgmStatements(sql);
    expect(out).not.toMatch(/pg_trgm/i);
    expect(out).not.toMatch(/gin_trgm_ops/i);
    expect(out).toMatch(/idx_articles_search_vector/);
    expect(out).toMatch(/idx_authors_name_fts/);
    expect(out).toMatch(/search_vector/);
  });
});
