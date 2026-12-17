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
  const pool = mysql.createPool({
    uri: url,
    ...LOCAL_AUTH,
    // Borrow/return hold a connection while the card answers (up to the card timeout), so a
    // stuck card service must not make every other request queue without limit.
    connectionLimit: 20,
    waitForConnections: true,
    queueLimit: 100,
    dateStrings: false,
    timezone: "Z",
    charset: "utf8mb4_unicode_ci",
  });
  // NOW() and DEFAULT CURRENT_TIMESTAMP must be UTC like the dates the driver sends ("Z").
  pool.pool.on("connection", (connection) => connection.query("SET time_zone = '+00:00'"));
  return pool;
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
