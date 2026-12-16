import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_DB_PATH = path.resolve(__dirname, "pathway.sqlite");
export const MIGRATIONS_DIR = path.resolve(__dirname, "migrations");

export interface MigrateOptions {
  dbPath?: string;
  reset?: boolean;
  skipSeed?: boolean;
  silent?: boolean;
}

export interface MigrateResult {
  dbPath: string;
  applied: string[];
  alreadyApplied: string[];
  seeded: boolean;
}

function removeDbFiles(dbPath: string): void {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const target = `${dbPath}${suffix}`;
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }
}

export async function runMigrations(
  options: MigrateOptions = {}
): Promise<MigrateResult> {
  const dbPath =
    options.dbPath ?? process.env.PATHWAY_DB_PATH ?? DEFAULT_DB_PATH;
  const silent = options.silent ?? false;

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  if (options.reset) {
    removeDbFiles(dbPath);
    if (!silent) {
      console.log(`[db:migrate] Reset database at ${dbPath}`);
    }
  }

  const db = new DatabaseSync(dbPath);

  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const existingRows = db
      .prepare("SELECT filename FROM schema_migrations ORDER BY filename ASC")
      .all() as Array<{ filename: string }>;
    const existingSet = new Set(existingRows.map((row) => row.filename));

    const migrationFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    const applied: string[] = [];
    const alreadyApplied: string[] = [];
    const insertMigration = db.prepare(
      "INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)"
    );

    for (const filename of migrationFiles) {
      if (existingSet.has(filename)) {
        alreadyApplied.push(filename);
        continue;
      }

      const fullPath = path.join(MIGRATIONS_DIR, filename);
      const sql = fs.readFileSync(fullPath, "utf8");

      db.exec("BEGIN IMMEDIATE");
      try {
        db.exec(sql);
        insertMigration.run(filename, new Date().toISOString());
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // Ignore rollback failure if transaction is already closed.
        }
        throw new Error(
          `Migration ${filename} failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      applied.push(filename);
      if (!silent) {
        console.log(`[db:migrate] Applied ${filename}`);
      }
    }

    let seeded = false;
    if (!options.skipSeed) {
      const bizCountRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM businesses")
        .get() as { cnt: number } | undefined;

      if ((bizCountRow?.cnt ?? 0) === 0) {
        const seedPath = path.resolve(__dirname, "seed.ts");
        if (fs.existsSync(seedPath)) {
          const seedModule = (await import(pathToFileURL(seedPath).href)) as {
            seedDatabase?: (database: DatabaseSync) => void | Promise<void>;
          };
          if (typeof seedModule.seedDatabase === "function") {
            await seedModule.seedDatabase(db);
            seeded = true;
            if (!silent) {
              console.log("[db:migrate] Seeded initial dataset via db/seed.ts");
            }
          } else if (!silent) {
            console.warn(
              "[db:migrate] db/seed.ts found but does not export seedDatabase(db)"
            );
          }
        } else if (!silent) {
          console.log(
            "[db:migrate] No db/seed.ts present yet; skipping seed step"
          );
        }
      }
    }

    return { dbPath, applied, alreadyApplied, seeded };
  } finally {
    db.close();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const reset = process.argv.includes("--reset");
  const skipSeed = process.argv.includes("--skip-seed");
  runMigrations({ reset, skipSeed })
    .then((result) => {
      console.log(
        `[db:migrate] Ready (${result.applied.length} applied, ${result.alreadyApplied.length} skipped, seeded=${result.seeded})`
      );
    })
    .catch((err) => {
      console.error("[db:migrate] Error:", err);
      process.exitCode = 1;
    });
}
