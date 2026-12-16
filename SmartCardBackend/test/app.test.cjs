const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { generateKeyPairSync, sign } = require("node:crypto");
const { mkdtempSync, rmSync } = require("node:fs");
const { once } = require("node:events");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { Database } = require("../dist/database");
const { CardSimulatorClient } = require("../dist/cardSimulatorClient");

const registration = ["CARD-SIM-001", "U001", "demo-key", 0];
const sample = {
  id: "tx-1", action: "BORROW", cardId: registration[0], userId: registration[1],
  deviceId: "OSC-001", cardEquipmentId: "OSC1", quantity: 1,
  timestamp: "2026-01-01T00:00:00Z", counter: 1, source: "SIMULATOR",
  signatureValid: true, payload: "00 01", signature: "test-signature",
};

test("SQLite explorer filters and pages allowlisted tables; failed writes roll back", () => {
  const db = new Database(":memory:");
  db.createUser("SV001", "Người thử nghiệm");
  db.registerCard(...registration, "SV001");
  assert.throws(() => db.registerCard("another-card", "U001", "other-key", 0, "sv001"), /đã có thẻ/);
  assert.equal(db.cardRegistration(registration[0]).isActive, 0);
  db.setCardActive(registration[0], true);
  const tx = (counter, id = "tx-" + counter) => ({
    ...sample, counter, id, action: counter % 2 ? "BORROW" : "RETURN",
  });
  db.recordTransaction(tx(1));
  assert.throws(() => db.recordTransaction(tx(2, "tx-1")));
  assert.equal(db.device("OSC-001").availableQuantity, 1);
  assert.equal(db.cardRegistration(registration[0]).counter, 1);
  assert.equal(db.transactions().length, 1);
  for (let counter = 2; counter <= 27; counter++) db.recordTransaction(tx(counter));
  assert.deepEqual(db.sqliteOverview().tables.map(({ count }) => count), [3, 1, 27]);
  assert.equal(db.sqliteRows("cards", "u001", 1).count, 1);
  assert.equal(db.sqliteRows("transactions", "%'_", 1).count, 0);
  const last = db.sqliteRows("transactions", "osc-001", 9);
  assert.equal(last.page, 2);
  assert.equal(last.rows.length, 2);
  assert.equal(last.columns.find(({ name }) => name === "id").primaryKey, true);
  assert.equal(db.sqliteRows("sqlite_schema", "", 1), undefined);
  db.removeCard(registration[0]);
  db.registerCard("replacement", "U001", "replacement-key", 0, "SV001");
  assert.throws(() => db.restoreCard(registration[0]), /đã có thẻ/);
  assert.equal(db.cardRegistration("replacement").isActive, 0);
  assert.equal(db.transactions().length, 27);
});

test("Bridge verifies signed transaction fields and maps holding IDs", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const hex = (buffer) => [...buffer].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
  const key = hex(publicKey.export({ type: "spki", format: "der" }).subarray(-65));
  const client = new CardSimulatorClient();
  let actionByte = 1;
  client.runBridge = async (operation) => {
    if (operation === "verify-pin") {
      return { ok: true, publicKey: key, data: "55 30 30 31 01 00 00", holding: "00" };
    }
    const payload = Buffer.concat([Buffer.from("U001"), Buffer.of(actionByte), Buffer.from("OSC1"), Buffer.of(1, 0, 1)]);
    return { ok: true, result: {
      publicKey: key, payload: hex(payload), signature: hex(sign("sha256", payload, privateKey)),
      holding: "01 4f 53 43 31", status: "00 00 01",
    } };
  };
  await client.verifyPin("1234");
  const valid = await client.transact("BORROW", "OSC-001", 1);
  assert.equal(valid.signatureValid, true);
  assert.deepEqual(valid.holding, ["OSC-001"]);
  actionByte = 2;
  await assert.rejects(client.transact("BORROW", "OSC-001", 1), /Không xác minh được giao dịch/);
});

test("Migrates existing cards without changing registration or history", (t) => {
  const dir = mkdtempSync(path.join(process.env.OPENCODE_TMPDIR || tmpdir(), "labcard-migration-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = path.join(dir, "old.sqlite");
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE cards (card_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, public_key_hex TEXT NOT NULL,
    algorithm TEXT NOT NULL, last_counter INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO cards (card_id, user_id, public_key_hex, algorithm, last_counter) VALUES ('CARD-SIM-001', 'U001', 'demo-key', 'ECDSA-P256-SHA256', 7);`);
  old.close();
  const db = new Database(file);
  try {
    const card = db.cardRegistration("CARD-SIM-001");
    assert.equal(card.counter, 7);
    assert.equal(card.ownerId, "U001");
    assert.equal(card.isActive, 1);
    assert.equal(card.deletedAt, null);
    assert.equal(db.user("u001").id, "U001");
    assert.equal(db.hasCurrentCard("u001"), true);
  } finally { db.db.close(); }
});

test("HTTP protects administration and enforces registration, activation, and removal", { timeout: 15_000 }, async (t) => {
  const dir = mkdtempSync(path.join(process.env.OPENCODE_TMPDIR || tmpdir(), "labcard-test-"));
  const file = path.join(dir, "temporary.sqlite");
  const bridge = String.raw`
    const { CardSimulatorClient } = require('./dist/cardSimulatorClient');
    let counter = 0;
    let holding = [];
    async function profile() {
      return { authenticated: true, cardId: 'CARD-SIM-001', userId: 'U001', publicKey: this.publicKey(), transactionCounter: counter, holding, personal: {name: 'Demo'} };
    }
    CardSimulatorClient.prototype.verifyPin = profile;
    CardSimulatorClient.prototype.profile = profile;
    CardSimulatorClient.prototype.publicKey = function () { return 'demo-key-' + this.simulatorPort; };
    CardSimulatorClient.prototype.changePin = async () => {};
    CardSimulatorClient.prototype.transact = async (action, deviceId, quantity) => {
      holding = action === 'BORROW' ? [deviceId] : [];
      return { id: 'tx-' + ++counter, counter, source: 'SIMULATOR', action, deviceId, quantity, cardId: 'CARD-SIM-001', userId: 'U001', timestamp: new Date().toISOString(), signatureValid: true, holding };
    };
    require('./dist/server');
  `;
  const child = spawn(process.execPath, ["-e", bridge], {
    cwd: path.join(__dirname, ".."), env: { ...process.env, PORT: "0", DB_PATH: file, CARD_ADMIN_PASSWORD: "test-admin-password", CARD_SIMULATOR_PORTS: "9025,9026" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  t.after(async () => { child.kill(); await closed; rmSync(dir, { recursive: true }); });
  const port = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = /listening at http:\/\/localhost:(\d+)/.exec(output);
      if (match) resolve(match[1]);
    });
    closed.then(() => reject(new Error("Server stopped before listening: " + output)), reject);
  });
  const base = "http://localhost:" + port;
  const call = (method, url, body, cookie) => fetch(base + url, {
    method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
  const post = (...args) => call("POST", ...args);
  const get = (url, cookie) => fetch(base + url, { headers: cookie ? { Cookie: cookie } : {} });
  const loginCookie = (response) => response.headers.getSetCookie().find((header) => header.startsWith("lab_account_session=")).split(";")[0];
  const dashboard = await fetch(base);
  assert.match(await dashboard.text(), /Khám phá SQLite/);
  assert.equal((await get("/api/db")).status, 401);
  assert.equal((await get("/api/transactions")).status, 401);
  assert.equal((await post("/api/borrow", { deviceId: "OSC-001" })).status, 401);
  assert.equal((await post("/api/card/verify-pin", { pin: "abc" })).status, 400);

  const pin = (account, simulatorPort) => post("/api/card/verify-pin", { pin: "1234", simulatorPort }, account);
  assert.equal((await pin()).status, 401);
  const enrollment = { ownerId: "SV001", pin: "1234" };
  assert.equal((await post("/api/cards", enrollment)).status, 401);
  assert.equal((await fetch(base + "/api/cards/users")).status, 401);
  assert.equal((await fetch(base + "/api/db/users")).status, 401);
  const password = "test-user-password";
  assert.equal((await post("/api/users/register", { id: "sv001", name: "Nguyễn An", password, role: "ADMIN" })).status, 201);
  assert.equal((await post("/api/users/register", { id: "SV001", name: "Tên trùng", password })).status, 409);
  assert.equal((await post("/api/users/register", { id: "SV002", name: "Nguyễn Bình", password })).status, 201);
  const user = loginCookie(await post("/api/users/login", { id: "sv001", password }));
  assert.equal((await (await get("/api/auth/me", user)).json()).account.role, "USER");
  assert.equal((await get("/api/db", user)).status, 403);
  assert.equal((await get("/api/cards/users", user)).status, 403);
  assert.equal((await post("/api/cards", enrollment, user)).status, 403);
  assert.equal((await pin(user)).status, 403);
  const login = await post("/api/cards/login", { password: "test-admin-password" });
  const admin = loginCookie(login);
  assert.equal((await (await get("/api/auth/me", admin)).json()).account.role, "ADMIN");
  const overview = await (await get("/api/db", admin)).json();
  assert.equal(overview.filename, "temporary.sqlite");
  assert.equal((await get("/api/db/sqlite_schema", admin)).status, 404);
  assert.equal((await get("/api/db/user_credentials", admin)).status, 404);
  assert.equal((await get("/api/db/devices?page=0", admin)).status, 400);
  assert.equal((await post("/api/db/devices", {}, admin)).status, 404);
  assert.equal((await get("/api/db/users", admin)).status, 200);
  assert.equal((await post("/api/cards", { ownerId: "ABSENT", pin: "1234" }, admin)).status, 404);
  assert.deepEqual(await (await fetch(base + "/api/card/slots")).json(), [9025, 9026]);
  assert.equal((await post("/api/cards", { ...enrollment, simulatorPort: 9027 }, admin)).status, 400);
  assert.equal((await post("/api/cards", enrollment, admin)).status, 201);
  assert.equal((await post("/api/cards", enrollment, admin)).status, 409);
  assert.equal((await pin(user)).status, 403);
  const [stored] = await (await fetch(base + "/api/cards", { headers: { Cookie: admin } })).json();
  assert.equal(stored.ownerName, "Nguyễn An");
  assert.equal(stored.isActive, 0);
  const url = "/api/cards/" + stored.cardId;
  assert.equal((await call("PATCH", url, { isActive: true })).status, 401);
  assert.equal((await call("PATCH", url, { isActive: true }, admin)).status, 200);
  assert.equal((await post("/api/cards", { ...enrollment, ownerId: "sv001", simulatorPort: 9026 }, admin)).status, 409);
  assert.equal((await post("/api/cards", { ...enrollment, ownerId: "SV002" }, admin)).status, 409);
  assert.equal((await post("/api/cards", { ...enrollment, ownerId: "SV002", simulatorPort: 9026 }, admin)).status, 201);
  const cards = await (await fetch(base + "/api/cards", { headers: { Cookie: admin } })).json();
  assert.equal(cards.length, 2);
  const second = cards.find(({ simulatorPort }) => simulatorPort === 9026);
  assert.equal(second.ownerId, "SV002");
  assert.notEqual(second.cardId, stored.cardId);
  const secondUrl = "/api/cards/" + second.cardId;
  assert.equal((await call("PATCH", secondUrl, { isActive: true }, admin)).status, 200);
  const user2 = loginCookie(await post("/api/users/login", { id: "SV002", password }));
  assert.equal((await pin(user, 9026)).status, 403);
  assert.equal((await pin(admin)).status, 403);
  const other = await pin(user2);
  assert.equal((await other.json()).profile.cardId, second.cardId);

  const unlocked = await pin(user);
  assert.equal(unlocked.status, 200);
  const pinCookie = unlocked.headers.getSetCookie()[0].split(";")[0];
  const cookie = user + "; " + pinCookie;
  assert.equal((await get("/api/card/profile", pinCookie)).status, 401);
  assert.equal((await (await get("/api/card/profile", user2 + "; " + pinCookie)).json()).authenticated, false);
  assert.equal((await (await fetch(base + "/api/card/profile", { headers: { Cookie: cookie } })).json()).personal.name, "Demo");
  assert.equal((await post("/api/borrow", { deviceId: "OSC-001", quantity: 2 }, cookie)).status, 400);
  const borrowed = await post("/api/borrow", { deviceId: "OSC-001" }, cookie);
  assert.equal(borrowed.status, 201);
  assert.deepEqual((await borrowed.json()).card.holding, ["OSC-001"]);
  assert.equal((await post("/api/borrow", { deviceId: "OSC-001" }, cookie)).status, 409);
  const returned = await post("/api/return", { deviceId: "OSC-001" }, cookie);
  assert.equal(returned.status, 201);
  const history = await (await get("/api/db/transactions?q=osc-001", admin)).json();
  assert.equal(history.count, 2);
  assert.ok(history.rows.every(({ signature_valid }) => signature_valid === 1));
  assert.ok(history.rows.every(({ owner_id, card_id }) => owner_id === "SV001" && card_id === stored.cardId));
  assert.equal((await (await get("/api/transactions", user)).json()).length, 2);
  assert.deepEqual(await (await get("/api/transactions", user2)).json(), []);
  assert.equal((await (await get("/api/transactions", admin)).json()).length, 2);

  const db = new DatabaseSync(file);
  db.prepare("UPDATE cards SET last_counter = 99 WHERE card_id = ?").run(stored.cardId);
  db.close();
  const mismatch = await post("/api/borrow", { deviceId: "OSC-001" }, cookie);
  assert.equal(mismatch.status, 409);
  assert.match((await mismatch.json()).message, /Chưa gửi lệnh/);
  const profile = await (await fetch(base + "/api/card/profile", { headers: { Cookie: cookie } })).json();
  assert.equal(profile.transactionCounter, 2);
  assert.equal((await post("/api/card/change-pin", { newPin: "5678" }, cookie)).status, 200);
  assert.equal((await post("/api/borrow", { deviceId: "OSC-001" }, cookie)).status, 401);
  const nextCookie = user + "; " + (await pin(user)).headers.getSetCookie()[0].split(";")[0];
  assert.equal((await call("PATCH", url, { isActive: false }, admin)).status, 200);
  assert.equal((await post("/api/cards", { ...enrollment, simulatorPort: 9026 }, admin)).status, 409);
  assert.equal((await post("/api/borrow", { deviceId: "OSC-001" }, nextCookie)).status, 401);
  assert.equal((await call("DELETE", url, undefined, admin)).status, 200);
  assert.equal((await post("/api/cards", enrollment, admin)).status, 409);
  assert.equal((await pin(user)).status, 403);
  const removed = await (await get("/api/db/cards", admin)).json();
  assert.equal(removed.rows.find(({ card_id }) => card_id === stored.cardId).is_active, 0);
  assert.ok(removed.rows.find(({ card_id }) => card_id === stored.cardId).deleted_at);
  assert.equal(removed.rows.find(({ card_id }) => card_id === second.cardId).is_active, 1);
  assert.equal((await (await get("/api/db/transactions", admin)).json()).count, 2);
  assert.equal((await call("PATCH", url, { restore: true }, admin)).status, 200);
  assert.equal((await pin(user)).status, 403);
  assert.equal((await call("PUT", "/api/cards/users/SV001/password", { password: "replacement-password" }, user)).status, 403);
  assert.equal((await call("PUT", "/api/cards/users/SV001/password", { password: "replacement-password" }, admin)).status, 200);
  assert.equal((await get("/api/transactions", user)).status, 401);
  const nextUser = loginCookie(await post("/api/users/login", { id: "SV001", password: "replacement-password" }));
  assert.equal((await post("/api/auth/logout", undefined, nextUser)).status, 204);
  assert.equal((await get("/api/transactions", nextUser)).status, 401);
});
