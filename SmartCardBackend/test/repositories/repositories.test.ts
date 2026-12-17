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

test("connections run in UTC so NOW() matches the dates the app writes", async () => {
  const [[row]] = await t.db.query<any[]>("SELECT @@session.time_zone AS zone");
  assert.equal(row.zone, "+00:00");
});

test("students: create, duplicate, bad code, search and rename", async () => {
  const students = new StudentsRepository(t.db);
  await students.create("CT050123", "Nguyễn An");
  await students.create("AT050124", "Trần Bình");
  await assert.rejects(students.create("CT050123", "Khác"), { code: "STUDENT_EXISTS" });
  await assert.rejects(students.create("ct050123", "x"), { code: "INVALID_STUDENT_CODE" });
  await assert.rejects(students.create("CT050125", "  "), { code: "INVALID_NAME" });
  assert.deepEqual((await students.list({ search: "bình" })).items.map((s) => s.code), ["AT050124"]);
  assert.deepEqual((await students.list({ search: "%" })).items, [], "LIKE wildcards are matched literally");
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

test("login attempts: count consecutive failures, list locked codes, reset", async () => {
  const attempts = new LoginAttemptsRepository(t.db);
  assert.equal(await attempts.failures("CT050123"), 0);
  assert.equal(await attempts.recordFailure("CT050123"), 1);
  assert.equal(await attempts.recordFailure("CT050123"), 2);
  assert.deepEqual((await attempts.locked(2)).map((l) => l.studentCode), ["CT050123"]);
  assert.deepEqual(await attempts.locked(3), []);
  await attempts.reset("CT050123");
  assert.equal(await attempts.failures("CT050123"), 0);
});

test("cards: one current card per student, status changes, removal", async () => {
  const cards = new CardsRepository(t.db);
  await cards.create({ id: "CARD-00000000000A", studentCode: "CT050123", instanceAid: "AID", publicKey: "04".padEnd(130, "a"), counter: 0 });
  await assert.rejects(cards.create({ id: "CARD-00000000000B", studentCode: "CT050123", instanceAid: "AID", publicKey: "04".padEnd(130, "b"), counter: 0 }),
    { code: "STUDENT_HAS_CARD" });
  assert.equal((await cards.currentForStudent("CT050123"))?.status, "ACTIVE");
  await cards.setStatus("CARD-00000000000A", "DISABLED");
  assert.equal((await cards.get("CARD-00000000000A"))?.status, "DISABLED");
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
  // Created before the single login form: such a name would be routed to the student login.
  await admins.create("at000001", "hash-3");
  assert.deepEqual(await admins.studentShapedUsernames(), ["at000001"]);
});

test("transactions: list filters by student and pages", async () => {
  const transactions = new TransactionsRepository(t.db);
  const page = await transactions.list({ studentCode: "CT050123", page: 1 });
  assert.deepEqual([page.items.length, page.total, page.pageSize], [0, 0, 25]);
});
