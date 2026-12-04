import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitSqliteStatements,
  stripSqliteComments,
} from '../scripts/splitSqliteStatements';

describe('stripSqliteComments', () => {
  it('removes block comments including BEGIN/END keywords', () => {
    const sql = `
      CREATE TABLE t (id TEXT);
      /* documented trigger sketch:
         BEGIN
           INSERT INTO x VALUES (1);
         END;
      */
      CREATE TABLE u (id TEXT);
    `;
    const stripped = stripSqliteComments(sql);
    assert.equal(/\bBEGIN\b/i.test(stripped), false);
    assert.equal(/\bEND\b/i.test(stripped), false);
    assert.match(stripped, /CREATE TABLE t/);
    assert.match(stripped, /CREATE TABLE u/);
  });
});

describe('splitSqliteStatements', () => {
  it('keeps real trigger bodies as one statement', () => {
    const sql = `
      CREATE TRIGGER articles_fts_ai AFTER INSERT ON articles BEGIN
        INSERT INTO articles_fts(article_id) VALUES (new.id);
      END;
      CREATE INDEX IF NOT EXISTS idx_articles_published_at ON articles(published_at DESC);
    `;
    const statements = splitSqliteStatements(sql);
    assert.equal(statements.length, 2);
    assert.match(statements[0], /^CREATE TRIGGER/i);
    assert.match(statements[0], /\bBEGIN\b/i);
    assert.match(statements[0], /\bEND\b/i);
    assert.match(statements[1], /^CREATE INDEX/i);
  });

  it('ignores BEGIN/END inside block comments when splitting', () => {
    const sql = `
      CREATE TABLE t (id TEXT);
      /*
        BEGIN
          DELETE FROM t;
        END;
      */
      CREATE TRIGGER tr AFTER INSERT ON t BEGIN
        SELECT 1;
      END;
    `;
    const statements = splitSqliteStatements(sql);
    assert.equal(statements.length, 2);
    assert.match(statements[0], /^CREATE TABLE t/i);
    assert.match(statements[1], /^CREATE TRIGGER tr/i);
    assert.match(statements[1], /\bBEGIN\b[\s\S]*\bEND\b/i);
  });
});
