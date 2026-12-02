import { createD1Client } from '@/lib/db/d1Client';
import type { SqliteDb } from '@/lib/db/sqliteTypes';
import { TursoProvider } from '@/lib/db/turso';

/**
 * Cloudflare D1 provider.
 * Reuses the SQLite query layer from TursoProvider; talks to D1 via REST.
 */
export class D1Provider extends TursoProvider {
  constructor(db?: SqliteDb) {
    super(db ?? createD1Client());
  }
}
