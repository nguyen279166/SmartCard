import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { parseSeedFile, seedDevices, seedStudents } from "../../src/seed/seed-data";
import { freshDatabase, TestDatabase } from "../support/test-database";

let t: TestDatabase;
before(async () => { t = await freshDatabase(); });
after(async () => { await t.drop(); });

const count = async (table: string) => Number((await t.db.query<any[]>(`SELECT COUNT(*) AS n FROM ${table}`))[0][0].n);

test("students: adds new rows, skips existing ones and never overwrites them", async () => {
  await t.db.query("INSERT INTO students (code, full_name) VALUES ('CT050123', 'Tên do admin sửa')");
  const result = await seedStudents(t.db, [
    { code: "CT050123", fullName: "Nguyễn Văn An" },
    { code: "DT060245", fullName: "  Trần   Thị Bình " },
  ]);
  assert.deepEqual(result, { added: 1, skipped: 1 });
  const [rows] = await t.db.query<any[]>("SELECT code, full_name FROM students ORDER BY code");
  assert.deepEqual(rows.map((r) => [r.code, r.full_name]), [["CT050123", "Tên do admin sửa"], ["DT060245", "Trần Thị Bình"]]);
  assert.deepEqual(await seedStudents(t.db, [{ code: "DT060245", fullName: "x" }]), { added: 0, skipped: 1 }, "rerun is a no-op");
});

test("students: one bad row rejects the whole file and writes nothing", async () => {
  const before = await count("students");
  await assert.rejects(seedStudents(t.db, [
    { code: "AT070301", fullName: "Lê Minh Châu" },
    { code: "ct070302", fullName: "Sai chữ thường" },
    { code: "AT070303", fullName: "" },
  ]), (error: Error) => /#2 .*ct070302/.test(error.message) && /#3 .*AT070303/.test(error.message));
  assert.equal(await count("students"), before);
});

test("students: a code listed twice in the file is rejected", async () => {
  await assert.rejects(seedStudents(t.db, [
    { code: "AT080001", fullName: "A" }, { code: "AT080001", fullName: "B" },
  ]), /#2 .*AT080001.*twice/);
});

test("devices: adds with available = total, skips existing codes without touching stock", async () => {
  // Migration 002 already created OSC1 (5 units); pretend 3 are on loan.
  await t.db.query("UPDATE devices SET available = 2 WHERE card_code = 'OSC1'");
  assert.deepEqual(await seedDevices(t.db, [
    { cardCode: "OSC1", name: "Máy hiện sóng", total: 9 },
    { cardCode: "MUL1", name: "Đồng hồ vạn năng", total: 8 },
  ]), { added: 1, skipped: 1 });
  const [rows] = await t.db.query<any[]>("SELECT card_code, total, available FROM devices WHERE card_code IN ('MUL1', 'OSC1') ORDER BY card_code");
  assert.deepEqual(rows.map((r) => [r.card_code, r.total, r.available]), [["MUL1", 8, 8], ["OSC1", 5, 2]]);
});

test("devices: bad code, name or total rejects the file", async () => {
  const before = await count("devices");
  await assert.rejects(seedDevices(t.db, [
    { cardCode: "lap1", name: "Laptop", total: 1 },
    { cardCode: "LAP2", name: "Laptop", total: -1 },
    { cardCode: "LAP3", name: " ", total: 1 },
  ]), (error: Error) => /#1/.test(error.message) && /#2/.test(error.message) && /#3/.test(error.message));
  assert.equal(await count("devices"), before);
});

test("parseSeedFile: needs a JSON array of objects", () => {
  assert.deepEqual(parseSeedFile('[{"code":"CT050123"}]', "students.json"), [{ code: "CT050123" }]);
  assert.throws(() => parseSeedFile("{", "students.json"), /students\.json.*JSON/);
  assert.throws(() => parseSeedFile('{"code":1}', "students.json"), /array/);
  assert.throws(() => parseSeedFile("[1]", "students.json"), /#1/);
});
