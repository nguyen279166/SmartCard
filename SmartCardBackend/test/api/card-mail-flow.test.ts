import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { adminClient, Client, startTestApp, TestApp } from "../support/test-app";

let app: TestApp;
let admin: Client;
let offApp: TestApp;
let offAdmin: Client;

before(async () => {
  app = await startTestApp({ mailEnabled: true });
  admin = await adminClient(app);
  offApp = await startTestApp();
  offAdmin = await adminClient(offApp);
});
after(async () => { await app.close(); await offApp.close(); });

const pendingMails = async (t: TestApp, cardId: string) =>
  (await t.database.db.query<any[]>("SELECT kind, status FROM card_mails WHERE card_id = ? ORDER BY id", [cardId]))[0];

test("issuing a card queues the mail and says where it goes; the card list shows its state", async () => {
  await admin.post("/api/admin/students", { code: "CT050123", fullName: "Nguyễn Văn An" });
  const issued = await admin.post("/api/admin/students/CT050123/card");
  assert.equal(issued.status, 201);
  assert.deepEqual(issued.body.mail, { email: "ct050123@actvn.edu.vn", queued: true, warning: null });
  assert.deepEqual((await pendingMails(app, issued.body.card.id)).map((m: any) => [m.kind, m.status]), [["ISSUED", "PENDING"]]);
  const listed = (await admin.get("/api/admin/cards")).body.find((c: any) => c.id === issued.body.card.id);
  assert.equal(listed.mail.status, "PENDING");
  assert.equal(listed.mail.email, "ct050123@actvn.edu.vn");
  assert.ok(!JSON.stringify(listed).includes(issued.body.defaultPin), "the PIN is not in the list");
});

test("unblocking queues a mail with the new PIN", async () => {
  const card = (await admin.get("/api/admin/cards")).body.find((c: any) => c.studentCode === "CT050123");
  const unblocked = await admin.post(`/api/admin/cards/${card.id}/unblock`);
  assert.equal(unblocked.status, 200);
  assert.equal(unblocked.body.mail.queued, true);
  assert.deepEqual((await pendingMails(app, card.id)).map((m: any) => [m.kind, m.status]),
    [["ISSUED", "FAILED"], ["PIN_RESET", "PENDING"]], "the mail with the old PIN is dropped");
});

test("a broken outbox is only a warning: the card is still issued", async () => {
  await admin.post("/api/admin/students", { code: "DT060245", fullName: "Trần Thị Bình" });
  await app.database.db.query("RENAME TABLE card_mails TO card_mails_off");
  try {
    const issued = await admin.post("/api/admin/students/DT060245/card");
    assert.equal(issued.status, 201);
    assert.match(issued.body.defaultPin, /^\d{6}$/);
    assert.equal(issued.body.mail.queued, false);
    assert.match(issued.body.mail.warning, /dt060245@actvn\.edu\.vn/);
  } finally {
    await app.database.db.query("RENAME TABLE card_mails_off TO card_mails");
  }
});

test("with mail turned off nothing is queued and the admin is warned", async () => {
  await offAdmin.post("/api/admin/students", { code: "AT070301", fullName: "Lê Minh Châu" });
  const issued = await offAdmin.post("/api/admin/students/AT070301/card");
  assert.equal(issued.status, 201);
  assert.equal(issued.body.mail.queued, false);
  assert.match(issued.body.mail.warning, /SMTP/);
  assert.deepEqual(await pendingMails(offApp, issued.body.card.id), []);
  const listed = (await offAdmin.get("/api/admin/cards")).body.find((c: any) => c.id === issued.body.card.id);
  assert.equal(listed.mail, null);
});

test("removing a card wipes the PIN of a mail still waiting", async () => {
  await admin.post("/api/admin/students", { code: "AT070305", fullName: "Tạ Văn Sơn" });
  const issued = await admin.post("/api/admin/students/AT070305/card");
  assert.equal((await admin.delete(`/api/admin/cards/${issued.body.card.id}`)).status, 200);
  const [[mail]] = await app.database.db.query<any[]>("SELECT status, pin_sealed FROM card_mails WHERE card_id = ?", [issued.body.card.id]);
  assert.equal(mail.status, "FAILED");
  assert.equal(mail.pin_sealed, null);
});
