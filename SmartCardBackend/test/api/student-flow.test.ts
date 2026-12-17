import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { adminClient, Client, issueActiveCard, startTestApp, studentClient, TestApp } from "../support/test-app";

let app: TestApp;
let admin: Client;

before(async () => {
  app = await startTestApp();
  admin = await adminClient(app);
});
after(async () => { await app.close(); });

test("login validates the student code and PIN format before touching the card", async () => {
  const client = new Client(app.url);
  const calls = app.card.verifyCalls;
  for (const code of ["ct000001", "XT000001", "CT00001", "CT0000011", " CT000001"]) {
    const response = await client.post("/api/student/login", { code, pin: "123456" });
    assert.deepEqual([response.status, response.body.code], [400, "INVALID_STUDENT_CODE"], code);
  }
  for (const pin of ["12345", "1234567", "12a456", 123456]) {
    assert.equal((await client.post("/api/student/login", { code: "CT000001", pin })).status, 400, String(pin));
  }
  assert.equal(app.card.verifyCalls, calls);
});

test("unknown code and wrong PIN get the same answer; two failures lock until an admin unblocks", async () => {
  const { cardId, pin } = await issueActiveCard(admin, "AT100001");
  const client = new Client(app.url);
  const unknown = await client.post("/api/student/login", { code: "AT999999", pin: "000000" });
  const wrongPin = pin === "000000" ? "111111" : "000000";
  const wrong = await client.post("/api/student/login", { code: "AT100001", pin: wrongPin });
  assert.deepEqual([unknown.status, unknown.body.message], [wrong.status, wrong.body.message]);
  assert.equal(wrong.status, 401);

  assert.equal((await client.post("/api/student/login", { code: "AT100001", pin: wrongPin })).status, 429);
  const callsBefore = app.card.verifyCalls;
  // However long the attacker waits, the card never gets its third (blocking) wrong PIN.
  await app.database.db.query("UPDATE login_attempts SET last_failed_at = NOW(3) - INTERVAL 1 DAY");
  for (const guess of [wrongPin, pin]) {
    assert.equal((await client.post("/api/student/login", { code: "AT100001", pin: guess })).status, 429);
  }
  assert.equal(app.card.verifyCalls, callsBefore, "the card is not tried while locked");
  assert.equal(app.card.cards.get("AT100001")!.tries, 1, "the card still has its last try");
  assert.deepEqual((await admin.get("/api/admin/overview")).body.lockedLogins.map((l: any) => l.studentCode), ["AT100001"]);

  const unblocked = await admin.post(`/api/admin/cards/${cardId}/unblock`);
  const login = await client.post("/api/student/login", { code: "AT100001", pin: unblocked.body.defaultPin });
  assert.deepEqual([login.status, login.body.mustChangePin], [200, true]);
});

test("parallel wrong guesses spend at most the lock limit of card tries", async () => {
  await issueActiveCard(admin, "AT100002");
  const guesses = await Promise.all(Array.from({ length: 5 }, () =>
    new Client(app.url).post("/api/student/login", { code: "AT100002", pin: "999999" })));
  assert.equal(app.card.cards.get("AT100002")!.tries, 1);
  assert.equal(guesses.filter((guess) => guess.status === 429).length, 4);
});

test("a PIN rejected during a session counts towards the lock", async () => {
  const { pin } = await issueActiveCard(admin, "AT100007");
  const student = await studentClient(app, "AT100007", pin);
  app.card.cards.get("AT100007")!.pin = "777555"; // changed behind the backend's back
  assert.equal((await student.get("/api/student/me")).status, 401);
  assert.equal(await app.ctx.attempts.failures("AT100007"), 1);
  assert.equal((await new Client(app.url).post("/api/student/login", { code: "AT100007", pin: "246810" })).status, 429);
  assert.equal(app.card.cards.get("AT100007")!.tries, 1, "the backend stopped before the card's last try");
});

test("first login forces a PIN change; the default PIN stops working", async () => {
  const { pin } = await issueActiveCard(admin, "CT100003");
  const student = new Client(app.url);
  const login = await student.post("/api/student/login", { code: "CT100003", pin });
  assert.deepEqual([login.status, login.body.mustChangePin], [200, true]);
  assert.equal((await student.get("/api/student/me")).body.code, "PIN_CHANGE_REQUIRED");

  const triesBefore = app.card.cards.get("CT100003")!.tries;
  const typo = await student.post("/api/student/pin", { currentPin: pin === "000000" ? "111111" : "000000", newPin: "135790" });
  assert.equal(typo.status, 400);
  assert.equal(app.card.cards.get("CT100003")!.tries, triesBefore, "a typo in the current PIN never reaches the card");
  assert.equal((await student.post("/api/student/pin", { currentPin: pin, newPin: pin })).body.code, "SAME_PIN");
  assert.equal((await student.post("/api/student/pin", { currentPin: pin, newPin: "13579" })).status, 400);
  for (const weak of ["111111", "123456", "987654", "890123"]) {
    assert.equal((await student.post("/api/student/pin", { currentPin: pin, newPin: weak })).body.code, "WEAK_PIN", weak);
  }

  assert.equal((await student.post("/api/student/pin", { currentPin: pin, newPin: "135790" })).status, 200);
  assert.equal((await student.get("/api/student/me")).status, 200);
  assert.equal((await new Client(app.url).post("/api/student/login", { code: "CT100003", pin })).status, 401);
  const relogin = await new Client(app.url).post("/api/student/login", { code: "CT100003", pin: "135790" });
  assert.deepEqual([relogin.status, relogin.body.mustChangePin], [200, false]);
});

test("borrow and return are signed by the card, recorded and change stock", async () => {
  const { pin } = await issueActiveCard(admin, "DT100004", "Lê Văn Dũng");
  const student = await studentClient(app, "DT100004", pin);
  const device = (await student.get("/api/devices")).body.find((d: any) => d.cardCode === "ARD1");

  const borrowed = await student.post("/api/student/borrow", { deviceId: device.id, quantity: 1 });
  assert.deepEqual([borrowed.status, borrowed.body.signatureValid], [201, true]);
  const me = (await student.get("/api/student/me")).body;
  assert.deepEqual(me.holding.map((h: any) => h.cardCode), ["ARD1"]);
  assert.deepEqual(me.reconcile, { onCardOnly: [], inLedgerOnly: [], cardCounterAhead: false });
  assert.equal(me.fullName, "Lê Văn Dũng");
  assert.equal((await student.post("/api/student/borrow", { deviceId: device.id })).body.code, "ALREADY_HOLDING");
  assert.equal((await student.post("/api/student/borrow", { deviceId: device.id, quantity: 2 })).status, 400);

  app.card.forgeNextSignature = true;
  const psu = (await student.get("/api/devices")).body.find((d: any) => d.cardCode === "PSU1");
  const forged = await student.post("/api/student/borrow", { deviceId: psu.id });
  assert.equal(forged.body.code, "BAD_SIGNATURE");
  // The card did record the borrow; the ledger refused it. /me reports the difference.
  const diverged = (await student.get("/api/student/me")).body.reconcile;
  assert.deepEqual(diverged, { onCardOnly: ["PSU1"], inLedgerOnly: [], cardCounterAhead: true });
  assert.equal((await admin.get("/api/admin/devices")).body.find((d: any) => d.id === psu.id).available, psu.available);

  assert.equal((await student.post("/api/student/return", { deviceId: device.id })).status, 201);
  const history = (await student.get("/api/student/transactions")).body;
  assert.deepEqual(history.items.map((tx: any) => tx.action), ["RETURN", "BORROW"]);
  assert.ok(history.items.every((tx: any) => tx.studentCode === "DT100004"));
});

test("profile is stored on the card and validated against the card's field sizes", async () => {
  const { pin } = await issueActiveCard(admin, "DT100005");
  const student = await studentClient(app, "DT100005", pin);
  const profile = { name: "Trần Thị Hoa", dateOfBirth: "2004-05-06", address: "Hà Nội", insuranceNumber: "BH123" };
  assert.equal((await student.put("/api/student/profile", profile)).status, 200);
  assert.deepEqual((await student.get("/api/student/me")).body.profile, profile);
  assert.equal((await student.put("/api/student/profile", { ...profile, name: "Đ".repeat(17) })).status, 400);
  assert.equal((await student.put("/api/student/profile", { ...profile, dateOfBirth: "06/05/2004" })).status, 400);
});

test("disabling the card ends the student's session", async () => {
  const { cardId, pin } = await issueActiveCard(admin, "CT100006");
  const student = await studentClient(app, "CT100006", pin);
  assert.equal((await student.get("/api/student/me")).status, 200);
  await admin.patch(`/api/admin/cards/${cardId}`, { status: "DISABLED" });
  assert.equal((await student.get("/api/student/me")).status, 401);
  const login = await new Client(app.url).post("/api/student/login", { code: "CT100006", pin: "246810" });
  assert.deepEqual([login.status, login.body.code], [403, "CARD_INACTIVE"]);
});
