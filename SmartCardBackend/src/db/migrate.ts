import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";
import { LOCAL_AUTH } from "./pool";

/** SmartCardBackend/migrations, both from src/db (tsx) and dist/db (compiled). */
export const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");

/**
 * Applies migrations/NNN_name.sql in order, once each, recorded in schema_migrations.
 * A named lock keeps two starting backends from migrating at the same time.
 */
export async function migrate(url: string, directory = MIGRATIONS_DIR): Promise<string[]> {
  const connection = await mysql.createConnection({ uri: url, ...LOCAL_AUTH, multipleStatements: true });
  try {
    const [[lock]] = await connection.query<mysql.RowDataPacket[]>("SELECT GET_LOCK('smartcard_migrate', 60) AS got");
    if (lock.got !== 1) throw new Error("Could not acquire the migration lock");
    await connection.query("SET time_zone = '+00:00'");
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) NOT NULL PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB`);
    const [rows] = await connection.query<mysql.RowDataPacket[]>("SELECT version FROM schema_migrations");
    const done = new Set(rows.map((row) => row.version as string));
    const files = (await readdir(directory)).filter((name) => /^\d{3}_[\w-]+\.sql$/.test(name)).sort();
    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      // MySQL commits DDL implicitly, so a failed file is not rolled back; migrations are written
      // with IF NOT EXISTS / INSERT IGNORE so the same file can simply run again.
      await connection.query(await readFile(path.join(directory, file), "utf8"));
      await connection.query("INSERT INTO schema_migrations (version) VALUES (?)", [file]);
      applied.push(file);
    }
    return applied;
  } finally {
    await connection.query("SELECT RELEASE_LOCK('smartcard_migrate')").catch(() => undefined);
    await connection.end();
  }
}
