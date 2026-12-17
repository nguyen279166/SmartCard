import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { migrate } from "../../src/db/migrate";
import { freshDatabase, TestDatabase } from "../support/test-database";

let t: TestDatabase;
before(async () => { t = await freshDatabase(); });
after(async () => { await t.drop(); });

const insertStudent = (code: string, name = "Nguyễn An") =>
  t.db.query("INSERT INTO students (code, full_name) VALUES (?, ?)", [code, name]);

test("migrations are recorded and a rerun applies nothing", async () => {
  assert.deepEqual(await migrate(t.url), []);
  const [rows] = await t.db.query<any[]>("SELECT version FROM schema_migrations ORDER BY version");
  assert.deepEqual(rows.map((row) => row.version), ["001_init.sql", "002_seed_devices.sql", "003_card_mails.sql"]);
});

test("student code must be CT, DT or AT followed by 6 digits, case-sensitive", async () => {
  for (const good of ["CT050123", "DT000000", "AT999999"]) await insertStudent(good);
  for (const bad of ["XX123456", "ct050123", "CT05012", "CT0501234", "CT05O123", ""]) {
    await assert.rejects(insertStudent(bad), /students_code_format|Data too long|cannot be null/, bad);
  }
});

test("student name cannot be blank", async () => {
  await assert.rejects(insertStudent("CT111111", "   "), /students_name_present/);
});

test("a student has at most one card that is not removed", async () => {
  await insertStudent("CT222222");
  const card = (id: string, key: string, status = "DISABLED") => t.db.query(
    "INSERT INTO cards (id, student_code, instance_aid, public_key, status, removed_at) VALUES (?, 'CT222222', 'AID', ?, ?, ?)",
    [id, key.padEnd(130, "0"), status, status === "REMOVED" ? new Date() : null]);
  await card("CARD-000000000001", "04a");
  await assert.rejects(card("CARD-000000000002", "04b"), /Duplicate entry/);
  await t.db.query("UPDATE cards SET status = 'REMOVED', removed_at = NOW(3) WHERE id = 'CARD-000000000001'");
  await card("CARD-000000000002", "04b");
  await assert.rejects(card("CARD-000000000003", "04a"), /Duplicate entry/, "public key is unique even after removal");
  await assert.rejects(t.db.query("UPDATE cards SET status = 'REMOVED' WHERE id = 'CARD-000000000002'"), /cards_removed_consistent/);
});

test("device stock cannot exceed total and codes are 4 upper-case characters", async () => {
  await assert.rejects(t.db.query("INSERT INTO devices (card_code, name, total, available) VALUES ('TST1', 'x', 1, 2)"), /devices_stock/);
  await assert.rejects(t.db.query("INSERT INTO devices (card_code, name, total, available) VALUES ('ts01', 'x', 1, 1)"), /devices_code_format/);
  await assert.rejects(t.db.query("UPDATE devices SET available = available - 10 WHERE card_code = 'PSU1'"), /out of range/i);
});

test("seeded devices exist with full stock", async () => {
  const [rows] = await t.db.query<any[]>("SELECT card_code, total, available FROM devices ORDER BY card_code");
  assert.deepEqual(rows.map((row) => [row.card_code, row.total === row.available]), [["ARD1", true], ["OSC1", true], ["PSU1", true]]);
});

test("a card mail holds the sealed PIN only while it is pending", async () => {
  await insertStudent("AT333333");
  await t.db.query("INSERT INTO cards (id, student_code, instance_aid, public_key) VALUES ('CARD-00000000000M', 'AT333333', 'AID', ?)",
    ["04".padEnd(130, "c")]);
  const mail = (status: string, pin: Buffer | null) => t.db.query(
    "INSERT INTO card_mails (card_id, email, kind, pin_sealed, status) VALUES ('CARD-00000000000M', 'at333333@actvn.edu.vn', 'ISSUED', ?, ?)",
    [pin, status]);
  await mail("PENDING", Buffer.alloc(34, 1));
  await assert.rejects(mail("PENDING", null), /card_mails_pin_only_while_pending/);
  await assert.rejects(mail("SENT", Buffer.alloc(34, 1)), /card_mails_pin_only_while_pending/);
  await mail("SENT", null);
});
