import assert from "node:assert/strict";
import { test } from "node:test";
import { PinVault } from "../../src/auth/pin-vault";
import { FailureLimiter, KeyedMutex } from "../../src/auth/rate-limit";
import { SessionStore } from "../../src/auth/session-store";
import { loadConfig } from "../../src/config";

const admin = { role: "ADMIN" as const, adminId: 1, username: "admin", mustChangePassword: false };

test("sessions expire after the TTL and each use slides the expiry", () => {
  let now = 0;
  const store = new SessionStore(1_000, { now: () => now });
  const token = store.create(admin);
  now = 900;
  assert.ok(store.get(token), "used before expiry");
  now = 1_800;
  assert.ok(store.get(token), "the previous use extended it");
  now = 2_801;
  assert.equal(store.get(token), undefined);
  assert.equal(store.get(undefined), undefined);
  assert.equal(store.get("forged"), undefined);
});

test("destroyWhere ends only the matching sessions", () => {
  const store = new SessionStore(1_000);
  const a = store.create(admin);
  const b = store.create({ ...admin, adminId: 2 });
  store.destroyWhere((s) => s.role === "ADMIN" && s.adminId === 2);
  assert.ok(store.get(a));
  assert.equal(store.get(b), undefined);
});

test("PIN vault round-trips, and a sealed PIN does not contain the PIN or open in another process", () => {
  const vault = new PinVault();
  const sealed = vault.seal("123456");
  assert.equal(vault.open(sealed), "123456");
  assert.ok(!sealed.data.toString("ascii").includes("123456"));
  assert.throws(() => new PinVault().open(sealed));
});

test("failure limiter locks at the limit and unlocks after the lock time", () => {
  let now = 0;
  const limiter = new FailureLimiter(2, 100, () => now);
  assert.equal(limiter.fail("admin"), null);
  assert.equal(limiter.fail("admin"), 100);
  assert.equal(limiter.lockedUntil("admin"), 100);
  now = 101;
  assert.equal(limiter.lockedUntil("admin"), null);
  limiter.fail("admin");
  limiter.reset("admin");
  assert.equal(limiter.fail("admin"), null, "reset clears the count");
});

test("keyed mutex serialises tasks per key and survives failures", async () => {
  const mutex = new KeyedMutex();
  const order: string[] = [];
  const slow = (name: string, ms: number) => async () => {
    order.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, ms));
    order.push(`end ${name}`);
  };
  await Promise.all([
    mutex.run("k", slow("a", 30)),
    mutex.run("k", async () => { order.push("failed"); throw new Error("boom"); }).catch(() => undefined),
    mutex.run("k", slow("b", 1)),
  ]);
  assert.deepEqual(order, ["start a", "end a", "failed", "start b", "end b"]);
});

test("config refuses weak or missing secrets", () => {
  const base = {
    DATABASE_URL: "mysql://x", ADMIN_PASSWORD: "long-enough-pass", CARD_SERVICE_URL: "http://card/",
    CARD_SERVICE_TOKEN: "t".repeat(24), CARD_MASTER_KEY: "ab".repeat(32),
  };
  assert.equal(loadConfig(base).cardServiceUrl, "http://card");
  assert.throws(() => loadConfig({ ...base, ADMIN_PASSWORD: "short" }), /ADMIN_PASSWORD/);
  assert.throws(() => loadConfig({ ...base, CARD_SERVICE_TOKEN: "short" }), /CARD_SERVICE_TOKEN/);
  assert.throws(() => loadConfig({ ...base, CARD_MASTER_KEY: "abcd" }), /CARD_MASTER_KEY/);
  assert.throws(() => loadConfig({ ...base, CARD_MASTER_KEY: undefined }), /CARD_MASTER_KEY/);
  // The login form sends anything shaped like a student code to the student login.
  assert.throws(() => loadConfig({ ...base, ADMIN_USERNAME: "CT050123" }), /ADMIN_USERNAME/);
  assert.throws(() => loadConfig({ ...base, ADMIN_USERNAME: " at000001 " }), /ADMIN_USERNAME/);
  assert.throws(() => loadConfig({ ...base, ADMIN_USERNAME: "ad min" }), /ADMIN_USERNAME/);
  assert.equal(loadConfig({ ...base, ADMIN_USERNAME: "lab-admin" }).adminUsername, "lab-admin");
});

test("mail config: off without SMTP_HOST, TLS required except for a local catcher, sane poll interval", () => {
  const base = {
    DATABASE_URL: "mysql://x", ADMIN_PASSWORD: "long-enough-pass", CARD_SERVICE_URL: "http://card/",
    CARD_SERVICE_TOKEN: "t".repeat(24), CARD_MASTER_KEY: "ab".repeat(32),
  };
  assert.equal(loadConfig(base).mail, null);
  assert.equal(loadConfig(base).mailEnabled, false);
  assert.equal(loadConfig({ ...base, SMTP_HOST: "  " }).mail, null);
  const real = loadConfig({ ...base, SMTP_HOST: "smtp.actvn.edu.vn", SMTP_PORT: "", MAIL_POLL_SECONDS: "" }).mail!;
  assert.deepEqual([real.port, real.pollMs, real.requireTls], [587, 5000, true], "empty values fall back to defaults");
  assert.equal(loadConfig({ ...base, SMTP_HOST: "mailpit", SMTP_PORT: "1025" }).mail!.requireTls, false);
  assert.equal(loadConfig({ ...base, SMTP_HOST: "smtp.actvn.edu.vn", SMTP_REQUIRE_TLS: "false" }).mail!.requireTls, false);
  assert.equal(loadConfig({ ...base, SMTP_HOST: "smtp.actvn.edu.vn", SMTP_SECURE: "true" }).mail!.requireTls, false, "implicit TLS needs no STARTTLS");
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: "h", MAIL_POLL_SECONDS: "999999999" }), /MAIL_POLL_SECONDS/);
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: "h", SMTP_PORT: "70000" }), /SMTP_PORT/);
});
