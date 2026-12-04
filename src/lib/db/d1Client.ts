import { readEnv } from '@/lib/env';
import type { SqliteDb, SqliteResult, SqliteStatement, SqliteValue } from '@/lib/db/sqliteTypes';

export type D1ClientOptions = {
  accountId: string;
  databaseId: string;
  apiToken: string;
  /** Override for tests. */
  fetchImpl?: typeof fetch;
};

type D1QueryApiResponse = {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: Array<{
    success?: boolean;
    error?: string;
    results?: Array<Record<string, unknown>>;
    meta?: Record<string, unknown>;
  }>;
};

function normalizeArgs(args: SqliteValue[] | undefined): Array<string | number | null> {
  if (!args || args.length === 0) return [];
  return args.map((value) => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'bigint') return Number(value);
    if (value instanceof Uint8Array) {
      throw new Error('D1 HTTP client does not support Uint8Array bind parameters');
    }
    return value;
  });
}

/**
 * Cloudflare D1 over the public REST query API.
 * Suitable for Astro SSR on Vercel/Node and for `scripts/migrate.ts`.
 * For high QPS prefer a Workers binding or a thin Worker proxy (D1 REST is rate-limited).
 */
function resolveCredential(option: string | undefined, ...envKeys: string[]): string {
  // Explicit option (including "") wins so tests can force missing credentials.
  if (option !== undefined) return option.trim();
  return readEnv(...envKeys);
}

export function createD1Client(options?: Partial<D1ClientOptions>): SqliteDb {
  const accountId = resolveCredential(
    options?.accountId,
    'PRIVATE_CLOUDFLARE_ACCOUNT_ID',
    'PRIVATE_R2_ACCOUNT_ID'
  );
  const databaseId = resolveCredential(options?.databaseId, 'PRIVATE_D1_DATABASE_ID');
  const apiToken = resolveCredential(options?.apiToken, 'PRIVATE_D1_API_TOKEN');
  const fetchImpl = options?.fetchImpl || fetch;

  if (!accountId || !databaseId || !apiToken) {
    throw new Error(
      'D1 requires PRIVATE_CLOUDFLARE_ACCOUNT_ID (or PRIVATE_R2_ACCOUNT_ID), PRIVATE_D1_DATABASE_ID, and PRIVATE_D1_API_TOKEN'
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  function throwIfFailed(
    response: Response,
    payload: D1QueryApiResponse
  ): asserts payload is D1QueryApiResponse {
    if (!response.ok || payload.success === false) {
      const detail =
        payload.errors
          ?.map((e) => {
            const message = e.message?.trim();
            if (message) return message;
            if (e.code != null) return `code ${e.code}`;
            return '';
          })
          .filter(Boolean)
          .join('; ') || `HTTP ${response.status}`;
      throw new Error(`D1 query failed: ${detail}`);
    }

    const batches = payload.result || [];
    for (const batch of batches) {
      if (batch && batch.success === false) {
        const detail = batch.error?.trim() || 'statement failed';
        throw new Error(`D1 query failed: ${detail}`);
      }
    }
  }

  function toQueryItem(stmt: SqliteStatement): { sql: string; params: Array<string | number | null> } {
    if (typeof stmt === 'string') return { sql: stmt, params: [] };
    return { sql: stmt.sql, params: normalizeArgs(stmt.args) };
  }

  async function execute(stmt: SqliteStatement): Promise<SqliteResult> {
    const body = toQueryItem(stmt);
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const payload = (await response.json()) as D1QueryApiResponse;
    throwIfFailed(response, payload);

    const batches = payload.result || [];
    const last = batches[batches.length - 1];
    const rows = (last?.results || []) as Array<Record<string, unknown>>;
    return { rows };
  }

  /**
   * Multi-statement write via D1 REST `{ batch: [...] }`.
   * Workers `DB.batch()` is documented as one SQLite transaction; REST uses the same shape.
   * Do not send BEGIN/COMMIT — D1 rejects transaction-control SQL on the API.
   */
  async function batch(stmts: SqliteStatement[]): Promise<SqliteResult[]> {
    if (stmts.length === 0) return [];
    if (stmts.length === 1) {
      return [await execute(stmts[0])];
    }

    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ batch: stmts.map(toQueryItem) }),
    });

    const payload = (await response.json()) as D1QueryApiResponse;
    throwIfFailed(response, payload);

    return (payload.result || []).map((item) => ({
      rows: (item?.results || []) as Array<Record<string, unknown>>,
    }));
  }

  return { execute, batch };
}
