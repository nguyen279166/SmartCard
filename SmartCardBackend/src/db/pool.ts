import mysql, { Pool, PoolConnection } from "mysql2/promise";

export type Db = Pool;

/**
 * MySQL 8 authenticates with caching_sha2_password, which needs the server's RSA key when the
 * connection has no TLS. The database is only reachable on the compose network (or loopback in
 * tests), so fetching that key from the server is accepted here.
 */
export const LOCAL_AUTH = { allowPublicKeyRetrieval: true } as const;

/** Pool for application queries. DATABASE_URL like mysql://user:pass@host:3306/smartcard */
export function createPool(url = requiredEnv("DATABASE_URL")): Db {
  return mysql.createPool({
    uri: url,
    ...LOCAL_AUTH,
    connectionLimit: 10,
    waitForConnections: true,
    dateStrings: false,
    timezone: "Z",
    charset: "utf8mb4_unicode_ci",
  });
}

/** Waits for MySQL to accept connections (it starts slower than the app in compose). */
export async function waitForDatabase(db: Db, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await db.query("SELECT 1");
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
}

/** Runs fn in one transaction; rolls back on any error. */
export async function inTransaction<T>(db: Db, fn: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await fn(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
