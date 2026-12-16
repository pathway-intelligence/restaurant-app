import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

const DEFAULT_CLOCK_ISO = "2026-12-16T15:00:00Z";

const globalForDb = globalThis as typeof globalThis & {
  __pathwayDb?: DatabaseSync;
  __pathwayDbPath?: string;
};

function toPlainRow<T>(value: T): T {
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === null
  ) {
    return Object.assign({}, value) as T;
  }
  return value;
}

/**
 * Node's built-in `node:sqlite` returns null-prototype objects from `.get()`
 * and `.all()`, which React 19 refuses to pass from Server Components to Client
 * Components. Wrap `db.prepare()` once so every query returns plain objects.
 */
function patchPlainRows(db: DatabaseSync): DatabaseSync {
  const originalPrepare = db.prepare.bind(db);

  db.prepare = ((sql: string): StatementSync => {
    const stmt = originalPrepare(sql);
    const originalGet = stmt.get.bind(stmt);
    const originalAll = stmt.all.bind(stmt);

    stmt.get = ((...args: Parameters<StatementSync["get"]>) => {
      return toPlainRow(originalGet(...args));
    }) as StatementSync["get"];

    stmt.all = ((...args: Parameters<StatementSync["all"]>) => {
      return originalAll(...args).map((row) => toPlainRow(row));
    }) as StatementSync["all"];

    return stmt;
  }) as DatabaseSync["prepare"];

  return db;
}

export function resolveDbPath(): string {
  return (
    process.env.PATHWAY_DB_PATH ??
    path.join(process.cwd(), "db", "pathway.sqlite")
  );
}

export function getDb(): DatabaseSync {
  const dbPath = resolveDbPath();

  if (globalForDb.__pathwayDb && globalForDb.__pathwayDbPath === dbPath) {
    return globalForDb.__pathwayDb;
  }

  if (globalForDb.__pathwayDb) {
    try {
      globalForDb.__pathwayDb.close();
    } catch {
      // Ignore close error on stale handle.
    }
  }

  const db = patchPlainRows(new DatabaseSync(dbPath));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  globalForDb.__pathwayDb = db;
  globalForDb.__pathwayDbPath = dbPath;
  return db;
}

export function closeDb(): void {
  if (globalForDb.__pathwayDb) {
    try {
      globalForDb.__pathwayDb.close();
    } finally {
      globalForDb.__pathwayDb = undefined;
      globalForDb.__pathwayDbPath = undefined;
    }
  }
}

export function withTx<T>(
  fn: (db: DatabaseSync) => T,
  db: DatabaseSync = getDb()
): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback failure if transaction already ended.
    }
    throw err;
  }
}

export function getAppNow(db: DatabaseSync = getDb()): string {
  try {
    const row = db
      .prepare("SELECT now_iso FROM app_clock WHERE id = 1")
      .get() as { now_iso?: string } | undefined;
    return row?.now_iso ?? DEFAULT_CLOCK_ISO;
  } catch {
    return DEFAULT_CLOCK_ISO;
  }
}
