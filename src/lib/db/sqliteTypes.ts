/** Minimal SQLite executor shared by Turso/libsql and Cloudflare D1 HTTP. */
export type SqliteValue = string | number | bigint | boolean | null | Uint8Array;

export type SqliteRow = Record<string, unknown>;

export type SqliteResult = {
  rows: SqliteRow[];
};

export type SqliteStatement =
  | string
  | {
      sql: string;
      args?: SqliteValue[];
    };

export type SqliteDb = {
  execute(stmt: SqliteStatement): Promise<SqliteResult>;
};
