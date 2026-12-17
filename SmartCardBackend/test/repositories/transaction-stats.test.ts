import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { TransactionsRepository } from "../../src/repositories/transactions-repository";
import { freshDatabase, TestDatabase } from "../support/test-database";

let t: TestDatabase;
let repo: TransactionsRepository;
let counter = 0;

before(async () => {
  t = await freshDatabase();
  repo = new TransactionsRepository(t.db);
  await t.db.query("INSERT INTO students (code, full_name) VALUES ('CT050123', 'An')");
  await t.db.query(
    `INSERT INTO cards (id, student_code, instance_aid, public_key, status)
     VALUES ('CARD-00000000000A', 'CT050123', 'AID', ?, 'ACTIVE')`, ["04" + "a".repeat(128)]);
  await t.db.query("INSERT INTO devices (card_code, name, total, available) VALUES ('ZZZ1', 'Máy đo', 10, 10), ('ZZZ2', 'Bo mạch', 10, 10)");
});
after(async () => { await t.drop(); });

async function tx(device: string, action: "BORROW" | "RETURN", utc: string) {
  counter += 1;
  await t.db.query(
    `INSERT INTO transactions (id, card_id, student_code, device_id, action, counter, payload, signature, signature_valid, created_at)
     SELECT UUID(), 'CARD-00000000000A', 'CT050123', id, ?, ?, ?, ?, 1, ? FROM devices WHERE card_code = ?`,
    [action, counter, "0".repeat(32), "0".repeat(16), utc, device]);
}

test("activity counts borrows and returns per Vietnam day, zero-filled, oldest first", async () => {
  // Now: 2026-12-17 10:00 in Hà Nội (03:00 UTC). A 3-day window is 15, 16 and 17 December there.
  const now = new Date("2026-12-17T03:00:00Z");
  await tx("ZZZ1", "BORROW", "2026-12-14 16:59:59.999"); // 14 Dec 23:59 local: before the window
  await tx("ZZZ1", "BORROW", "2026-12-14 17:00:00.000"); // 15 Dec 00:00 local
  await tx("ZZZ1", "RETURN", "2026-12-15 16:59:59.000"); // 15 Dec 23:59 local
  await tx("ZZZ2", "BORROW", "2026-12-16 18:00:00.000"); // 17 Dec 01:00 local
  await tx("ZZZ2", "BORROW", "2026-12-17 02:00:00.000"); // 17 Dec 09:00 local
  await tx("ZZZ1", "BORROW", "2026-12-17 02:30:00.000");

  const stats = await repo.activity(3, now);
  assert.deepEqual(stats.daily, [
    { date: "2026-12-15", borrows: 1, returns: 1 },
    { date: "2026-12-16", borrows: 0, returns: 0 },
    { date: "2026-12-17", borrows: 3, returns: 0 },
  ]);
  assert.deepEqual(stats.topDevices, [
    { deviceId: stats.topDevices[0].deviceId, name: "Bo mạch", borrows: 2 },
    { deviceId: stats.topDevices[1].deviceId, name: "Máy đo", borrows: 2 },
  ], "ties are ordered by name; the borrow before the window is not counted");
});

test("an empty window still has one zero row per day", async () => {
  const stats = await repo.activity(7, new Date("2020-01-10T12:00:00Z"));
  assert.equal(stats.daily.length, 7);
  assert.equal(stats.daily[0].date, "2020-01-04");
  assert.equal(stats.daily[6].date, "2020-01-10");
  assert.ok(stats.daily.every((day) => day.borrows === 0 && day.returns === 0));
  assert.deepEqual(stats.topDevices, []);
});
