import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue, StatementSync } from 'node:sqlite';

/**
 * A minimal D1Database on top of node:sqlite (the same SQLite engine D1 uses): enough of
 * prepare().bind().first()/all()/run() and batch() for the repository. Used because
 * @cloudflare/vitest-pool-workers needs vitest 4 (this repo is on vitest 5) and Miniflare's v5 beta
 * API is unstable; the real D1 emulation is exercised by the live `wrangler dev` e2e instead.
 */
class Statement {
  private values: SQLInputValue[] = [];
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
  ) {}
  /** Compiled lazily: a batch may create a table and an index on it. */
  private get stmt(): StatementSync {
    return this.db.prepare(this.sql);
  }
  bind(...values: unknown[]): this {
    this.values = values.map((v) => (v === undefined ? null : v)) as SQLInputValue[];
    return this;
  }
  async first<T>(): Promise<T | null> {
    return (this.stmt.get(...this.values) as T | undefined) ?? null;
  }
  async all<T>(): Promise<{ results: T[]; success: true; meta: Record<string, unknown> }> {
    return { results: this.stmt.all(...this.values) as T[], success: true, meta: {} };
  }
  async run(): Promise<{ success: true; meta: { changes: number; last_row_id: number } }> {
    const r = this.stmt.run(...this.values);
    return {
      success: true,
      meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) },
    };
  }
}

export function createD1Shim(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const shim = {
    prepare: (sql: string) => new Statement(db, sql),
    async batch(statements: Statement[]) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
  return shim as unknown as D1Database;
}
