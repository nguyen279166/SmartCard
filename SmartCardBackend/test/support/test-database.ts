import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { createPool, Db, LOCAL_AUTH } from "../../src/db/pool";
import { migrate } from "../../src/db/migrate";

/** Root URL of the throwaway test MySQL (see `./project test`). */
const ROOT_URL = process.env.TEST_DATABASE_ROOT_URL ?? "mysql://root:test-root-pw@127.0.0.1:3307";

export interface TestDatabase {
  db: Db;
  url: string;
  drop(): Promise<void>;
}

/** A fresh, migrated database with a random name; drop() removes it. */
export async function freshDatabase(): Promise<TestDatabase> {
  const name = `smartcard_test_${randomBytes(4).toString("hex")}`;
  const admin = await mysql.createConnection({ uri: ROOT_URL, ...LOCAL_AUTH });
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.end();
  const url = `${ROOT_URL}/${name}`;
  await migrate(url);
  const db = createPool(url);
  return {
    db,
    url,
    async drop() {
      await db.end();
      const cleanup = await mysql.createConnection({ uri: ROOT_URL, ...LOCAL_AUTH });
      await cleanup.query(`DROP DATABASE \`${name}\``);
      await cleanup.end();
    },
  };
}
