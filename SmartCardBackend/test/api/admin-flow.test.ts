import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { cardAdminKey } from "../../src/card/card-keys";
import { ADMIN_PASSWORD, adminClient, Client, issueActiveCard, NEW_ADMIN_PASSWORD, startTestApp, studentClient, TestApp } from "../support/test-app";

let app: TestApp;
let admin: Client;

before(async () => {
  app = await startTestApp({ adminLock: { maxFailures: 3, lockMs: 60_000 } });
  admin = await adminClient(app);
});
after(async () => { await app.close(); });

test("seeded admin must change the password; the old one stops working; wrong logins lock", async () => {
  const fresh = new Client(app.url);
  assert.equal((await fresh.post("/api/admin/login", { username: "admin", password: ADMIN_PASSWORD })).status, 401);
  const wrong = await fresh.post("/api/admin/login", { username: "nobody", password: "whatever-password" });
  assert.equal(wrong.status, 401);
  await fresh.post("/api/admin/login", { username: "nobody", password: "x" });
  assert.equal((await fresh.post("/api/admin/login", { username: "nobody", password: "x" })).status, 429);
  assert.equal((await fresh.post("/api/admin/login", { username: "admin", password: NEW_ADMIN_PASSWORD })).status, 200);
  assert.equal((await fresh.post("/api/admin/password", { currentPassword: NEW_ADMIN_PASSWORD, newPassword: "short" })).status, 400);
  assert.equal((await fresh.post("/api/admin/password", { currentPassword: "wrong", newPassword: "another-long-password" })).status, 400);
  await fresh.post("/api/admin/password", { currentPassword: "wrong", newPassword: "another-long-password" });
  const guessing = await fresh.post("/api/admin/password", { currentPassword: "wrong", newPassword: "another-long-password" });
  assert.equal(guessing.status, 429, "guessing the current password from a session is limited too");
});

test("issuing a card returns the default PIN once and keeps no copy", async () => {
  await admin.post("/api/admin/students", { code: "AT200001", fullName: "Phạm Minh" });
  const issued = await admin.post("/api/admin/students/AT200001/card");
  assert.equal(issued.status, 201);
  assert.match(issued.body.defaultPin, /^\d{6}$/);
  assert.equal(issued.body.card.status, "ACTIVE", "a new card is usable at once, no separate activation");
  const listed = JSON.stringify((await admin.get("/api/admin/cards")).body);
  assert.ok(!listed.includes(`"${issued.body.defaultPin}"`), "the PIN is not in later responses");
  const [rows] = await app.database.db.query<any[]>("SELECT * FROM cards WHERE id = ?", [issued.body.card.id]);
  assert.ok(!JSON.stringify(rows).includes(issued.body.defaultPin), "the PIN is not stored");
  assert.equal(app.card.cards.get("AT200001")!.adminKey, cardAdminKey(Buffer.alloc(32, 7), "AT200001"));

  assert.equal((await admin.post("/api/admin/students/AT200001/card")).body.code, "STUDENT_HAS_CARD");
  assert.equal((await admin.post("/api/admin/students/AT299999/card")).status, 404);
  assert.equal((await admin.post("/api/admin/students/at200001/card")).status, 400);
});

test("student code format is enforced when creating students", async () => {
  for (const code of ["ab123456", "CT12345", "CT1234567", "BT123456", "ct123456"]) {
    const response = await admin.post("/api/admin/students", { code, fullName: "Ai đó" });
    assert.deepEqual([response.status, response.body.code], [400, "INVALID_STUDENT_CODE"], code);
  }
  assert.equal((await admin.post("/api/admin/students", { code: "CT200002", fullName: "  " })).status, 400);
  assert.equal((await admin.post("/api/admin/students", { code: "CT200002", fullName: "Đúng" })).status, 201);
  assert.equal((await admin.post("/api/admin/students", { code: "CT200002", fullName: "Lặp" })).status, 409);
});

test("a card on loan cannot be removed; after the return it can, and the student can get a new card", async () => {
  const { cardId, pin } = await issueActiveCard(admin, "DT200003");
  const student = await studentClient(app, "DT200003", pin);
  const device = (await student.get("/api/devices")).body[0];
  await student.post("/api/student/borrow", { deviceId: device.id });

  const blocked = await admin.delete(`/api/admin/cards/${cardId}`);
  assert.deepEqual([blocked.status, blocked.body.code], [409, "CARD_HOLDING"]);
  await student.post("/api/student/return", { deviceId: device.id });
  assert.equal((await admin.delete(`/api/admin/cards/${cardId}`)).status, 200);
  assert.equal(app.card.cards.has("DT200003"), false);
  assert.equal((await student.get("/api/student/me")).status, 401);
  assert.equal((await admin.post("/api/admin/students/DT200003/card")).status, 201);
});

test("removing a card while a borrow is in flight waits for it and then refuses", async () => {
  const { cardId, pin } = await issueActiveCard(admin, "DT200006");
  const student = await studentClient(app, "DT200006", pin);
  const device = (await student.get("/api/devices")).body[0];
  app.card.borrowDelayMs = 300;
  const borrow = student.post("/api/student/borrow", { deviceId: device.id });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const removal = await admin.delete(`/api/admin/cards/${cardId}`);
  app.card.borrowDelayMs = 0;
  assert.equal((await borrow).status, 201);
  assert.deepEqual([removal.status, removal.body.code], [409, "CARD_HOLDING"]);
  assert.equal(app.card.cards.has("DT200006"), true);
});

test("an orphan instance left by an interrupted issue is replaced on the next issue", async () => {
  await admin.post("/api/admin/students", { code: "AT200007", fullName: "Mồ Côi" });
  await app.card.install("AT200007", "000000", "00".repeat(16));
  const issued = await admin.post("/api/admin/students/AT200007/card");
  assert.equal(issued.status, 201);
  assert.equal(app.card.cards.get("AT200007")!.pin, issued.body.defaultPin);
});

test("unblock resets a blocked card to a new default PIN the student must change", async () => {
  const { cardId } = await issueActiveCard(admin, "CT200004");
  app.card.cards.get("CT200004")!.tries = 0;
  const blocked = await new Client(app.url).post("/api/student/login", { code: "CT200004", pin: "123123" });
  assert.equal(blocked.status, 423);

  const unblocked = await admin.post(`/api/admin/cards/${cardId}/unblock`);
  assert.match(unblocked.body.defaultPin, /^\d{6}$/);
  const login = await new Client(app.url).post("/api/student/login", { code: "CT200004", pin: unblocked.body.defaultPin });
  assert.deepEqual([login.status, login.body.mustChangePin], [200, true]);
});

test("devices: create, reject duplicate codes, keep total above units on loan, archive", async () => {
  const created = await admin.post("/api/admin/devices", { cardCode: "CAM1", name: "Camera", total: 2 });
  assert.equal(created.status, 201);
  assert.equal((await admin.post("/api/admin/devices", { cardCode: "CAM1", name: "Khác", total: 1 })).status, 409);
  assert.equal((await admin.post("/api/admin/devices", { cardCode: "cam2", name: "Khác", total: 1 })).status, 400);
  assert.equal((await admin.post("/api/admin/devices", { cardCode: "CAM2", name: "Khác", total: -1 })).status, 400);

  const { pin } = await issueActiveCard(admin, "AT200005");
  const student = await studentClient(app, "AT200005", pin);
  await student.post("/api/student/borrow", { deviceId: created.body.id });
  assert.equal((await admin.patch(`/api/admin/devices/${created.body.id}`, { total: 0 })).body.code, "TOTAL_BELOW_ON_LOAN");
  const updated = await admin.patch(`/api/admin/devices/${created.body.id}`, { total: 5, archived: true });
  assert.deepEqual([updated.body.total, updated.body.available, updated.body.archived], [5, 4, true]);
  assert.equal((await student.post("/api/student/borrow", { deviceId: created.body.id })).body.code, "DEVICE_ARCHIVED");
});

test("overview and transaction filters", async () => {
  const overview = (await admin.get("/api/admin/overview")).body;
  assert.ok(overview.students >= 5);
  assert.ok(overview.cards.ACTIVE >= 1);
  assert.deepEqual(overview.stockMismatches, []);
  const filtered = (await admin.get("/api/admin/transactions?student=AT200005")).body;
  assert.ok(filtered.items.length >= 1 && filtered.items.every((tx: any) => tx.studentCode === "AT200005"));
  assert.equal((await admin.get("/api/admin/transactions?student=bad")).status, 400);
});

test("stats: daily activity for 7, 14 or 30 days; other windows are refused", async () => {
  const stats = (await admin.get("/api/admin/stats?days=7")).body;
  assert.equal(stats.days, 7);
  assert.equal(stats.daily.length, 7);
  assert.ok(stats.daily.at(-1).borrows >= 1, "the borrows made earlier in this file count today");
  assert.ok(stats.topDevices.length >= 1);
  assert.equal((await admin.get("/api/admin/stats")).body.daily.length, 14, "14 days by default");
  for (const bad of ["0", "31", "abc", "7.5"]) assert.equal((await admin.get(`/api/admin/stats?days=${bad}`)).status, 400, bad);
});
