import { Db, inTransaction } from "../db/pool";
import { deviceCode, deviceName, deviceTotal } from "../repositories/devices-repository";
import { studentCode, studentName } from "../repositories/students-repository";

export interface SeedResult { added: number; skipped: number }

/** A seed file is a JSON array of objects; anything else is refused with the file name. */
export function parseSeedFile(text: string, name: string): Record<string, unknown>[] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch (error) {
    throw new Error(`${name} is not valid JSON: ${(error as Error).message}`);
  }
  if (!Array.isArray(data)) throw new Error(`${name} must be a JSON array of rows`);
  data.forEach((row, index) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) throw new Error(`${name} row #${index + 1} is not an object`);
  });
  return data as Record<string, unknown>[];
}

/**
 * Checks every row with the same rules as the API, then inserts the rows whose key is new, all
 * in one transaction. Existing rows are left as they are, so a rerun never undoes admin edits.
 */
async function seed<T extends unknown[]>(db: Db, rows: unknown[], options: {
  validate: (row: Record<string, unknown>) => { key: string; values: T };
  existing: string;
  insert: string;
}): Promise<SeedResult> {
  const problems: string[] = [];
  const seen = new Set<string>();
  const valid: { key: string; values: T }[] = [];
  rows.forEach((raw, index) => {
    const row = (raw ?? {}) as Record<string, unknown>;
    try {
      const { key, values } = options.validate(row);
      if (seen.has(key)) throw new Error(`${key} is listed twice`);
      seen.add(key);
      valid.push({ key, values });
    } catch (error) {
      problems.push(`#${index + 1} ${JSON.stringify(row)}: ${(error as Error).message}`);
    }
  });
  if (problems.length) throw new Error(`Nothing was written. Fix these rows:\n  ${problems.join("\n  ")}`);
  if (!valid.length) return { added: 0, skipped: 0 };
  return inTransaction(db, async (connection) => {
    // Lock the keys that exist so a parallel create cannot slip in between this read and the inserts.
    const [rows] = await connection.query<any[]>(options.existing, [valid.map((row) => row.key)]);
    const existing = new Set(rows.map((row) => row.k as string));
    const fresh = valid.filter((row) => !existing.has(row.key));
    for (const row of fresh) await connection.query(options.insert, row.values);
    return { added: fresh.length, skipped: valid.length - fresh.length };
  });
}

export function seedStudents(db: Db, rows: unknown[]): Promise<SeedResult> {
  return seed(db, rows, {
    validate: (row) => {
      const code = studentCode(row.code);
      return { key: code, values: [code, studentName(row.fullName)] };
    },
    existing: "SELECT code AS k FROM students WHERE code IN (?) FOR UPDATE",
    insert: "INSERT INTO students (code, full_name) VALUES (?, ?)",
  });
}

export function seedDevices(db: Db, rows: unknown[]): Promise<SeedResult> {
  return seed(db, rows, {
    validate: (row) => {
      const code = deviceCode(row.cardCode);
      const total = deviceTotal(row.total);
      return { key: code, values: [code, deviceName(row.name), total, total] };
    },
    existing: "SELECT card_code AS k FROM devices WHERE card_code IN (?) FOR UPDATE",
    insert: "INSERT INTO devices (card_code, name, total, available) VALUES (?, ?, ?, ?)",
  });
}
