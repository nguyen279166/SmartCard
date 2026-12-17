import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { performCardTransaction, CardCall } from "../../src/services/inventory-transaction-service";
import { freshDatabase, TestDatabase } from "../support/test-database";

let t: TestDatabase;
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
// Uncompressed point = last 65 bytes of the SPKI DER.
const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-65).toString("hex");
let cardCounter = 0;
let deviceId = 0;

/** Signs like the applet: studentId(8) action(1) equipment(4) quantity(1) counter(2). */
function cardResponse(action: "BORROW" | "RETURN", equipment = "OSC1", student = "CT050123", counter = ++cardCounter) {
  const payload = Buffer.alloc(16);
  payload.write(student, 0, "ascii");
  payload[8] = action === "BORROW" ? 1 : 2;
  payload.write(equipment, 9, "ascii");
  payload[13] = 1;
  payload.writeUInt16BE(counter, 14);
  return { payload: payload.toString("hex"), signature: sign("sha256", payload, keys.privateKey).toString("hex"), counter };
}

const borrow = (call: CardCall, id = deviceId) =>
  performCardTransaction(t.db, { cardId: "CARD-000000000001", deviceId: id, action: "BORROW" }, call);
const giveBack = (call: CardCall) =>
  performCardTransaction(t.db, { cardId: "CARD-000000000001", deviceId, action: "RETURN" }, call);
const stock = async (id = deviceId) =>
  ((await t.db.query<any[]>("SELECT available FROM devices WHERE id = ?", [id]))[0][0].available as number);
const storedCounter = async () =>
  ((await t.db.query<any[]>("SELECT counter FROM cards WHERE id = 'CARD-000000000001'"))[0][0].counter as number);

before(async () => {
  t = await freshDatabase();
  await t.db.query("INSERT INTO students (code, full_name) VALUES ('CT050123', 'Nguyễn An')");
  await t.db.query(`INSERT INTO cards (id, student_code, instance_aid, public_key, status)
    VALUES ('CARD-000000000001', 'CT050123', 'AID', ?, 'ACTIVE')`, [publicKey]);
});
after(async () => { await t.drop(); });
let sequence = 0;
const equipment = () => `X${String(sequence).padStart(3, "0")}`;
beforeEach(async () => {
  sequence++;
  const [result] = await t.db.query<any>(
    "INSERT INTO devices (card_code, name, total, available) VALUES (?, 'Test', 1, 1)", [equipment()]);
  deviceId = result.insertId;
});

test("borrow takes one unit, records the signed transaction and advances the counter", async () => {
  const tx = await borrow(async ({ device }) => cardResponse("BORROW", device.cardCode));
  assert.equal(await stock(), 0);
  assert.equal(tx.signatureValid, true);
  assert.equal(await storedCounter(), cardCounter);
  const giveBackTx = await giveBack(async () => cardResponse("RETURN", equipment()));
  assert.equal(giveBackTx.action, "RETURN");
  assert.equal(await stock(), 1);
});

test("no stock: the card is never called", async () => {
  await t.db.query("UPDATE devices SET available = 0 WHERE id = ?", [deviceId]);
  let called = false;
  await assert.rejects(borrow(async () => { called = true; return cardResponse("BORROW", equipment()); }), { code: "OUT_OF_STOCK" });
  assert.equal(called, false);
});

test("archived device cannot be borrowed but can be returned to", async () => {
  await t.db.query("UPDATE devices SET archived_at = NOW(3), available = 0 WHERE id = ?", [deviceId]);
  await assert.rejects(borrow(async () => cardResponse("BORROW", equipment())), { code: "DEVICE_ARCHIVED" });
  await giveBack(async () => cardResponse("RETURN", equipment()));
  assert.equal(await stock(), 1);
});

test("a card failure rolls back and changes nothing", async () => {
  const before = await storedCounter();
  await assert.rejects(borrow(async () => { throw new Error("card down"); }), /card down/);
  assert.equal(await stock(), 1);
  assert.equal(await storedCounter(), before);
});

test("a forged signature, wrong payload or replayed counter is refused", async () => {
  const forged = cardResponse("BORROW", equipment());
  forged.signature = forged.signature.replace(/^(..)(..)/, "$1ff");
  await assert.rejects(borrow(async () => forged), { code: "BAD_SIGNATURE" });
  await assert.rejects(borrow(async () => cardResponse("BORROW", "ZZZZ")), { code: "PAYLOAD_MISMATCH" });
  await assert.rejects(borrow(async () => cardResponse("RETURN", equipment())), { code: "PAYLOAD_MISMATCH" });
  await assert.rejects(borrow(async () => cardResponse("BORROW", equipment(), "AT000001")), { code: "PAYLOAD_MISMATCH" });
  await assert.rejects(borrow(async () => cardResponse("BORROW", equipment(), "CT050123", await storedCounter())), { code: "STALE_COUNTER" });
  assert.equal(await stock(), 1);
});

test("inactive card is refused before the card is called", async () => {
  await t.db.query("UPDATE cards SET status = 'DISABLED' WHERE id = 'CARD-000000000001'");
  try {
    await assert.rejects(borrow(async () => cardResponse("BORROW", equipment())), { code: "CARD_INACTIVE" });
  } finally {
    await t.db.query("UPDATE cards SET status = 'ACTIVE' WHERE id = 'CARD-000000000001'");
  }
});

test("two borrows of the last unit: exactly one reaches the card", async () => {
  let calls = 0;
  const call: CardCall = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return cardResponse("BORROW", equipment());
  };
  const results = await Promise.allSettled([borrow(call), borrow(call)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(calls, 1);
  assert.equal(await stock(), 0);
});
