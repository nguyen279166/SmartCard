import { readFileSync } from "node:fs";
import path from "node:path";
import { createPool, waitForDatabase } from "../db/pool";
import { parseSeedFile, seedDevices, seedStudents } from "./seed-data";

/** Usage: node dist/seed/seed-cli.js students|devices <file.json>  (DATABASE_URL from the environment) */
const LOADERS = { students: seedStudents, devices: seedDevices } as const;

async function main(): Promise<void> {
  const [kind, file] = process.argv.slice(2);
  if (!(kind in LOADERS) || !file) throw new Error("Usage: seed-cli students|devices <file.json>");
  const rows = parseSeedFile(readFileSync(file, "utf8"), path.basename(file));
  const db = createPool();
  try {
    await waitForDatabase(db, 10_000);
    const result = await LOADERS[kind as keyof typeof LOADERS](db, rows);
    console.log(`${kind}: ${result.added} added, ${result.skipped} already existed (left unchanged).`);
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
