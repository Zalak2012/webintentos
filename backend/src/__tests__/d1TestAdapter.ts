import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface SqliteStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
}

type DatabaseSyncConstructor = new (location: string) => SqliteDatabase;

function createMemorySqlite(): SqliteDatabase {
  const sqliteModule = (
    process as unknown as {
      getBuiltinModule?: (id: string) => { DatabaseSync: DatabaseSyncConstructor };
    }
  ).getBuiltinModule?.('node:sqlite');

  if (!sqliteModule?.DatabaseSync) {
    throw new Error('Node >= 22 built-in node:sqlite is required for D1 tests.');
  }

  return new sqliteModule.DatabaseSync(':memory:');
}

class LocalPreparedStatement {
  private readonly sql: string;
  private readonly db: SqliteDatabase;
  private readonly params: unknown[];

  constructor(db: SqliteDatabase, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    const normalized = values.map((v) => {
      if (v === undefined) return null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
    });
    return new LocalPreparedStatement(
      this.db,
      this.sql,
      normalized,
    ) as unknown as D1PreparedStatement;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...this.params);
    if (!row) {
      return null;
    }
    if (colName) {
      return (row[colName] as T) ?? null;
    }
    return { ...row } as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...this.params);
    return {
      results: [],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
        changed_db: Number(info.changes ?? 0) > 0,
        changes: Number(info.changes ?? 0),
      },
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.params);
    return {
      results: rows.map((r) => ({ ...r }) as T),
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: rows.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async raw(options?: { columnNames?: boolean }): Promise<unknown[]> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...this.params);
    if (options?.columnNames) {
      const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
      return [cols, ...rows.map((r) => Object.values(r))];
    }
    return rows.map((r) => Object.values(r));
  }
}

export function createTestD1Database(): D1Database {
  const sqlite = createMemorySqlite();
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = resolve(currentDir, '../../migrations');
  const migrationFiles = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    const migrationSql = readFileSync(resolve(migrationsDir, file), 'utf8');
    sqlite.exec(migrationSql);
  }

  const adapter: D1Database = {
    prepare(query: string): D1PreparedStatement {
      return new LocalPreparedStatement(sqlite, query) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      const results: D1Result<T>[] = [];
      sqlite.exec('BEGIN');
      try {
        for (const stmt of statements) {
          results.push(await stmt.run<T>());
        }
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
      return results;
    },
    async exec(query: string): Promise<D1ExecResult> {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      return new ArrayBuffer(0);
    },
    withSession(): D1DatabaseSession {
      throw new Error('withSession not implemented in test adapter');
    },
  };

  return adapter;
}
