import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { AdminsRepository } from "../../src/repositories/admins-repository";
import { CardsRepository } from "../../src/repositories/cards-repository";
import { DevicesRepository } from "../../src/repositories/devices-repository";
import { LoginAttemptsRepository } from "../../src/repositories/login-attempts-repository";
import { StudentsRepository } from "../../src/repositories/students-repository";
import { TransactionsRepository } from "../../src/repositories/transactions-repository";
import { freshDatabase, TestDatabase } from "../support/test-database";

let t: TestDatabase;
before(async () => { t = await freshDatabase(); });
after(async () => { await t.drop(); });

test("students: create, duplicate, bad code, search and rename", async () => {
  const students = new StudentsRepository(t.db);
  await students.create("CT050123", "Nguyễn An");
  await students.create("AT050124", "Trần Bình");
  await assert.rejects(students.create("CT050123", "Khác"), { code: "STUDENT_EXISTS" });
  await assert.rejects(students.create("ct050123", "x"), { code: "INVALID_STUDENT_CODE" });
  await assert.rejects(students.create("CT050125", "  "), { code: "INVALID_NAME" });
  assert.deepEqual((await students.list({ search: "bình" })).items.map((s) => s.code), ["AT050124"]);
  await students.rename("CT050123", "Nguyễn Văn An");
  assert.equal((await students.get("CT050123"))?.fullName, "Nguyễn Văn An");
  await assert.rejects(students.rename("DT999999", "x"), { code: "STUDENT_NOT_FOUND" });
});

test("devices: create, duplicate code, total cannot drop below units on loan", async () => {
  const devices = new DevicesRepository(t.db);
  const id = await devices.create({ cardCode: "LAP1", name: "Laptop", total: 3 });
  await assert.rejects(devices.create({ cardCode: "LAP1", name: "x", total: 1 }), { code: "DEVICE_EXISTS" });
  await assert.rejects(devices.create({ cardCode: "lap2", name: "x", total: 1 }), { code: "INVALID_DEVICE_CODE" });
  await t.db.query("UPDATE devices SET available = 1 WHERE id = ?", [id]);
  await assert.rejects(devices.update(id, { total: 1 }), { code: "TOTAL_BELOW_ON_LOAN" });
  const updated = await devices.update(id, { total: 5, name: "Laptop Dell" });
  assert.deepEqual([updated.total, updated.available, updated.name], [5, 3, "Laptop Dell"]);
  await devices.update(id, { archived: true });
  assert.equal((await devices.list({ includeArchived: false })).some((d) => d.id === id), false);
  assert.equal((await devices.list({ includeArchived: true })).some((d) => d.id === id), true);
});

test("login attempts: lock after the limit, reset on success, expire", async () => {
  const attempts = new LoginAttemptsRepository(t.db);
  assert.equal(await attempts.lockedUntil("CT050123"), null);
  assert.equal(await attempts.recordFailure("CT050123", 2, 60_000), null);
  const lockedUntil = await attempts.recordFailure("CT050123", 2, 60_000);
  assert.ok(lockedUntil && lockedUntil.getTime() > Date.now());
  assert.ok(await attempts.lockedUntil("CT050123"));
  await attempts.reset("CT050123");
  assert.equal(await attempts.lockedUntil("CT050123"), null);
  await attempts.recordFailure("AT050124", 1, -1_000);
  assert.equal(await attempts.lockedUntil("AT050124"), null, "an expired lock no longer blocks");
});

test("cards: one current card per student, status changes, removal", async () => {
  const cards = new CardsRepository(t.db);
  await cards.create({ id: "CARD-00000000000A", studentCode: "CT050123", instanceAid: "AID", publicKey: "04".padEnd(130, "a"), counter: 0 });
  await assert.rejects(cards.create({ id: "CARD-00000000000B", studentCode: "CT050123", instanceAid: "AID", publicKey: "04".padEnd(130, "b"), counter: 0 }),
    { code: "STUDENT_HAS_CARD" });
  assert.equal((await cards.currentForStudent("CT050123"))?.status, "DISABLED");
  await cards.setStatus("CARD-00000000000A", "ACTIVE");
  assert.equal((await cards.get("CARD-00000000000A"))?.status, "ACTIVE");
  await cards.markRemoved("CARD-00000000000A");
  assert.equal(await cards.currentForStudent("CT050123"), null);
  assert.equal((await cards.list()).length, 1);
});

test("admins: create, find, change password clears the forced change", async () => {
  const admins = new AdminsRepository(t.db);
  await admins.create("admin", "hash-1");
  const admin = await admins.findByUsername("admin");
  assert.equal(admin?.mustChangePassword, true);
  await admins.setPassword(admin!.id, "hash-2");
  assert.deepEqual([(await admins.get(admin!.id))?.passwordHash, (await admins.get(admin!.id))?.mustChangePassword], ["hash-2", false]);
  assert.equal(await admins.count(), 1);
});

test("transactions: list filters by student and pages", async () => {
  const transactions = new TransactionsRepository(t.db);
  const page = await transactions.list({ studentCode: "CT050123", page: 1 });
  assert.deepEqual([page.items.length, page.total, page.pageSize], [0, 0, 25]);
});
