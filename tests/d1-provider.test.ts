import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createD1Client } from '../src/lib/db/d1Client';
import { D1Provider } from '../src/lib/db/d1';
import type { SqliteDb } from '../src/lib/db/sqliteTypes';

describe('createD1Client', () => {
  it('requires account, database id and token', () => {
    assert.throws(
      () =>
        createD1Client({
          accountId: '',
          databaseId: 'db',
          apiToken: 'token',
        }),
      /D1 requires/
    );
  });

  it('posts SQL to the Cloudflare D1 query endpoint', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body || '{}')),
      });
      return new Response(
        JSON.stringify({
          success: true,
          result: [{ success: true, results: [{ id: 'a1', title: 'Hello' }] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const db = createD1Client({
      accountId: 'acc123',
      databaseId: 'db-uuid',
      apiToken: 'secret-token',
      fetchImpl,
    });

    const res = await db.execute({
      sql: 'SELECT id, title FROM articles WHERE id = ?',
      args: ['a1'],
    });

    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://api.cloudflare.com/client/v4/accounts/acc123/d1/database/db-uuid/query'
    );
    assert.deepEqual(calls[0].body, {
      sql: 'SELECT id, title FROM articles WHERE id = ?',
      params: ['a1'],
    });
    assert.deepEqual(res.rows, [{ id: 'a1', title: 'Hello' }]);
  });

  it('surfaces API errors', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          success: false,
          errors: [{ code: 7400, message: 'no such table: articles' }],
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );

    const db = createD1Client({
      accountId: 'acc',
      databaseId: 'db',
      apiToken: 'tok',
      fetchImpl,
    });

    await assert.rejects(() => db.execute('SELECT 1'), /no such table/);
  });

  it('surfaces error code when message is missing', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ success: false, errors: [{ code: 7403 }] }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });

    const db = createD1Client({
      accountId: 'acc',
      databaseId: 'db',
      apiToken: 'tok',
      fetchImpl,
    });

    await assert.rejects(() => db.execute('SELECT 1'), /code 7403/);
  });

  it('posts multi-statement writes as a REST batch body', async () => {
    const calls: Array<{ body: unknown }> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      calls.push({ body: JSON.parse(String(init?.body || '{}')) });
      return new Response(
        JSON.stringify({
          success: true,
          result: [
            { success: true, results: [] },
            { success: true, results: [] },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const db = createD1Client({
      accountId: 'acc',
      databaseId: 'db',
      apiToken: 'tok',
      fetchImpl,
    });

    assert.equal(typeof db.batch, 'function');
    await db.batch!([
      { sql: 'DELETE FROM article_tags WHERE article_id = ?', args: ['a1'] },
      { sql: 'INSERT OR IGNORE INTO article_tags (article_id, tag_id) VALUES (?, ?)', args: ['a1', 't1'] },
    ]);

    assert.deepEqual(calls[0].body, {
      batch: [
        { sql: 'DELETE FROM article_tags WHERE article_id = ?', params: ['a1'] },
        {
          sql: 'INSERT OR IGNORE INTO article_tags (article_id, tag_id) VALUES (?, ?)',
          params: ['a1', 't1'],
        },
      ],
    });
  });
});

describe('D1Provider', () => {
  it('runs SQLite provider queries through the injected executor', async () => {
    const executed: string[] = [];
    const db: SqliteDb = {
      async execute(stmt) {
        const sql = typeof stmt === 'string' ? stmt : stmt.sql;
        executed.push(sql);
        if (/COUNT\(\*\)/.test(sql)) {
          return { rows: [{ total: 0 }] };
        }
        return { rows: [] };
      },
    };

    const provider = new D1Provider(db);
    const page = await provider.getLatestArticles(1, 10, 'en');
    assert.equal(page.total, 0);
    assert.equal(page.items.length, 0);
    assert.ok(executed.some((sql) => /FROM articles/i.test(sql)));
  });
});
