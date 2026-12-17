import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { CardMailJob, MailMessage, MailTransport } from "../../src/mail/card-mail-job";
import { CardMailOutbox, outboxKey, studentEmail } from "../../src/mail/card-mail-outbox";
import { freshDatabase, TestDatabase } from "../support/test-database";

let t: TestDatabase;
let outbox: CardMailOutbox;
const warnings: string[] = [];

/** Records what would be sent; `fail` makes the next sends throw like nodemailer does. */
class FakeTransport implements MailTransport {
  sent: MailMessage[] = [];
  fail: ((message: MailMessage) => Error) | null = null;
  delayMs = 0;
  async send(message: MailMessage) {
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (this.fail) throw this.fail(message);
    this.sent.push(message);
  }
}
const smtpError = (responseCode: number | undefined, text: string, command?: string) =>
  Object.assign(new Error(text), { responseCode, command });

function jobWith(transport: MailTransport, maxAttempts = 3) {
  return new CardMailJob(outbox, transport, { intervalMs: 60_000, maxAttempts, publicUrl: "http://localhost:3456", log: { warn: (m) => warnings.push(m) } });
}
async function card(id: string, code: string, status = "ACTIVE") {
  await t.db.query("INSERT INTO students (code, full_name) VALUES (?, 'Nguyễn Văn An')", [code]);
  await t.db.query(`INSERT INTO cards (id, student_code, instance_aid, public_key, status, removed_at)
    VALUES (?, ?, 'AID', ?, ?, ?)`, [id, code, "04" + Buffer.from(id).toString("hex").padStart(128, "0"),
    status, status === "REMOVED" ? new Date() : null]);
}
const row = async (id: number) => (await t.db.query<any[]>("SELECT * FROM card_mails WHERE id = ?", [id]))[0][0];
const lastId = async () => Number((await t.db.query<any[]>("SELECT MAX(id) AS id FROM card_mails"))[0][0].id);

before(async () => {
  t = await freshDatabase();
  outbox = new CardMailOutbox(t.db, outboxKey(Buffer.alloc(32, 7)));
});
after(async () => { await t.drop(); });
beforeEach(() => { warnings.length = 0; });

test("the address is the student code in lower case at actvn.edu.vn", () => {
  assert.equal(studentEmail("CT050123"), "ct050123@actvn.edu.vn");
});

test("a queued mail is sent with the card details and the PIN, then the PIN is wiped", async () => {
  await card("CARD-00000000000A", "CT050123");
  const { email } = await outbox.enqueue("CARD-00000000000A", "CT050123", "ISSUED", "482913");
  assert.equal(email, "ct050123@actvn.edu.vn");
  const id = await lastId();
  assert.ok(!(await row(id)).pin_sealed.toString("latin1").includes("482913"), "the PIN is stored encrypted");
  const transport = new FakeTransport();
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 1, failed: 0, retried: 0 });
  assert.equal(transport.sent.length, 1);
  const [mail] = transport.sent;
  assert.equal(mail.to, "ct050123@actvn.edu.vn");
  for (const part of ["482913", "CT050123", "Nguyễn Văn An", "CARD-00000000000A", "http://localhost:3456"]) {
    assert.ok(mail.text.includes(part), `the mail mentions ${part}`);
  }
  const sent = await row(id);
  assert.equal(sent.status, "SENT");
  assert.equal(sent.pin_sealed, null);
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 0, failed: 0, retried: 0 }, "nothing is sent twice");
  assert.equal((await outbox.latestByCard()).get("CARD-00000000000A")?.status, "SENT");
});

test("a mailbox that does not exist (5xx) fails at once with a warning, never an exception", async () => {
  await card("CARD-00000000000B", "DT060245");
  await outbox.enqueue("CARD-00000000000B", "DT060245", "ISSUED", "111222");
  const transport = new FakeTransport();
  transport.fail = () => smtpError(550, "550 5.1.1 Mailbox not found", "RCPT TO");
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 0, failed: 1, retried: 0 });
  const failed = await row(await lastId());
  assert.equal(failed.status, "FAILED");
  assert.equal(failed.pin_sealed, null);
  assert.match(failed.last_error, /Mailbox not found/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /dt060245@actvn\.edu\.vn/);
  assert.ok(!warnings[0].includes("111222"), "the PIN is never logged");
  assert.equal((await outbox.latestByCard()).get("CARD-00000000000B")?.status, "FAILED");
});

test("a temporary failure is retried later, then given up after the last attempt", async () => {
  await card("CARD-00000000000C", "AT070301");
  await outbox.enqueue("CARD-00000000000C", "AT070301", "ISSUED", "333444");
  const id = await lastId();
  const transport = new FakeTransport();
  transport.fail = () => smtpError(undefined, "connect ECONNREFUSED");
  const job = jobWith(transport, 2);
  assert.deepEqual(await job.runOnce(), { sent: 0, failed: 0, retried: 1 });
  const waiting = await row(id);
  assert.equal(waiting.status, "PENDING");
  assert.ok(waiting.next_attempt_at.getTime() > Date.now(), "the retry waits");
  assert.deepEqual(await job.runOnce(), { sent: 0, failed: 0, retried: 0 }, "not due yet");
  await t.db.query("UPDATE card_mails SET next_attempt_at = NOW(3) WHERE id = ?", [id]);
  assert.deepEqual(await job.runOnce(), { sent: 0, failed: 1, retried: 0 });
  assert.equal((await row(id)).status, "FAILED");
  assert.equal((await row(id)).pin_sealed, null);
});

test("a newer mail for the same card replaces one still waiting, so an old PIN is never sent", async () => {
  await card("CARD-00000000000D", "CT050124");
  await outbox.enqueue("CARD-00000000000D", "CT050124", "ISSUED", "555666");
  await outbox.enqueue("CARD-00000000000D", "CT050124", "PIN_RESET", "777888");
  const transport = new FakeTransport();
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 1, failed: 0, retried: 0 });
  assert.equal(transport.sent.length, 1);
  assert.ok(transport.sent[0].text.includes("777888"));
  assert.ok(!transport.sent[0].text.includes("555666"));
});

test("a card removed before the job runs gets no mail", async () => {
  await card("CARD-00000000000E", "CT050125");
  await outbox.enqueue("CARD-00000000000E", "CT050125", "ISSUED", "999000");
  await t.db.query("UPDATE cards SET status = 'REMOVED', removed_at = NOW(3) WHERE id = 'CARD-00000000000E'");
  const transport = new FakeTransport();
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 0, failed: 1, retried: 0 });
  assert.equal(transport.sent.length, 0);
});

test("two ticks never send the same mail twice", async () => {
  await card("CARD-00000000000F", "CT050126");
  await outbox.enqueue("CARD-00000000000F", "CT050126", "ISSUED", "121212");
  const transport = new FakeTransport();
  transport.delayMs = 150;
  const job = jobWith(transport);
  const [first, second] = await Promise.all([job.runOnce(), job.runOnce()]);
  // The second tick joins the pass already running instead of starting another one.
  assert.deepEqual(first, { sent: 1, failed: 0, retried: 0 });
  assert.deepEqual(second, first);
  assert.equal(transport.sent.length, 1);
});

test("a wrong SMTP password (535) is retried, not given up: fixing the config still delivers", async () => {
  await card("CARD-00000000000G", "CT050127");
  await outbox.enqueue("CARD-00000000000G", "CT050127", "ISSUED", "565656");
  const id = await lastId();
  const transport = new FakeTransport();
  transport.fail = () => Object.assign(smtpError(535, "535 Authentication failed", "AUTH PLAIN"), { code: "EAUTH" });
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 0, failed: 0, retried: 1 });
  assert.equal((await row(id)).status, "PENDING");
  transport.fail = null;
  await t.db.query("UPDATE card_mails SET next_attempt_at = NOW(3) WHERE id = ?", [id]);
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 1, failed: 0, retried: 0 });
});

test("a row whose PIN cannot be decrypted fails alone and does not block the others", async () => {
  await card("CARD-00000000000H", "CT050128");
  await card("CARD-00000000000I", "CT050129");
  await outbox.enqueue("CARD-00000000000H", "CT050128", "ISSUED", "101010");
  const bad = await lastId();
  await t.db.query("UPDATE card_mails SET pin_sealed = ? WHERE id = ?", [Buffer.alloc(34, 9), bad]);
  await outbox.enqueue("CARD-00000000000I", "CT050129", "ISSUED", "202020");
  const transport = new FakeTransport();
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 1, failed: 1, retried: 0 });
  assert.equal((await row(bad)).status, "FAILED");
  assert.equal((await row(bad)).pin_sealed, null);
  assert.deepEqual(transport.sent.map((m) => m.to), ["ct050129@actvn.edu.vn"]);
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 0, failed: 0, retried: 0 }, "the queue keeps moving");
});

test("a sealed PIN only opens for its own card", async () => {
  await card("CARD-00000000000J", "DT060246");
  await card("CARD-00000000000K", "DT060247");
  await outbox.enqueue("CARD-00000000000J", "DT060246", "ISSUED", "303030");
  const first = await lastId();
  await outbox.enqueue("CARD-00000000000K", "DT060247", "ISSUED", "404040");
  await t.db.query("UPDATE card_mails SET pin_sealed = (SELECT p FROM (SELECT pin_sealed AS p FROM card_mails WHERE id = ?) x) WHERE id = ?",
    [first, await lastId()]);
  const transport = new FakeTransport();
  assert.deepEqual(await jobWith(transport).runOnce(), { sent: 1, failed: 1, retried: 0 });
  assert.ok(!transport.sent.some((m) => m.to.startsWith("dt060247") && m.text.includes("303030")), "a copied blob is refused");
});

test("a mail replaced while it is being sent is not marked sent over the replacement", async () => {
  await card("CARD-00000000000L", "DT060248");
  await outbox.enqueue("CARD-00000000000L", "DT060248", "ISSUED", "505050");
  const old = await lastId();
  const transport = new FakeTransport();
  let replaced = false;
  transport.send = async (message) => {
    if (!replaced) { replaced = true; await outbox.enqueue("CARD-00000000000L", "DT060248", "PIN_RESET", "606060"); }
    transport.sent.push(message);
  };
  await jobWith(transport).runOnce();
  assert.equal((await row(old)).status, "FAILED", "the replaced row keeps its state");
  const fresh = await lastId();
  assert.equal((await row(fresh)).status, "PENDING");
  await jobWith(transport).runOnce();
  assert.ok(transport.sent.at(-1)!.text.includes("606060"), "the new PIN still goes out");
});

test("a database error on one mail does not stop the rest of the batch", async () => {
  await card("CARD-00000000000N", "AT070302");
  await card("CARD-00000000000O", "AT070303");
  await outbox.enqueue("CARD-00000000000N", "AT070302", "ISSUED", "707070");
  const broken = await lastId();
  await outbox.enqueue("CARD-00000000000O", "AT070303", "ISSUED", "808080");
  const original = outbox.markSent.bind(outbox);
  outbox.markSent = async (id: number) => { if (id === broken) throw new Error("connection lost"); return original(id); };
  try {
    const transport = new FakeTransport();
    const result = await jobWith(transport).runOnce();
    assert.equal(transport.sent.length, 2);
    assert.equal(result.sent, 1);
    assert.equal((await row(await lastId())).status, "SENT");
    assert.ok(warnings.some((w) => /connection lost/.test(w)));
  } finally {
    outbox.markSent = original;
  }
});

test("a mail claimed too many times (crash loop) is given up at claim time", async () => {
  await card("CARD-00000000000P", "AT070304");
  await outbox.enqueue("CARD-00000000000P", "AT070304", "ISSUED", "909090");
  const id = await lastId();
  await t.db.query("UPDATE card_mails SET attempts = 3 WHERE id = ?", [id]);
  const transport = new FakeTransport();
  assert.deepEqual(await jobWith(transport, 3).runOnce(), { sent: 0, failed: 1, retried: 0 });
  assert.equal(transport.sent.length, 0);
  assert.equal((await row(id)).status, "FAILED");
});
