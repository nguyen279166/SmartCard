import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { hashPassword } from "../../src/auth/password-hash";
import { ADMIN_PASSWORD, adminClient, Client, issueActiveCard, startTestApp, studentClient, TestApp } from "../support/test-app";

let app: TestApp;
let clients: Record<"anonymous" | "adminMustChange" | "admin" | "studentMustChange" | "student", Client>;

const ADMIN_ROUTES: [string, string, unknown?][] = [
  ["GET", "/api/admin/overview"],
  ["GET", "/api/admin/stats"],
  ["GET", "/api/admin/students"],
  ["POST", "/api/admin/students", {}],
  ["PATCH", "/api/admin/students/CT000009", { fullName: "x" }],
  ["POST", "/api/admin/students/CT000009/card", {}],
  ["GET", "/api/admin/cards"],
  ["PATCH", "/api/admin/cards/CARD-NONE", { status: "ACTIVE" }],
  ["DELETE", "/api/admin/cards/CARD-NONE"],
  ["POST", "/api/admin/cards/CARD-NONE/unblock", {}],
  ["GET", "/api/admin/devices"],
  ["POST", "/api/admin/devices", {}],
  ["PATCH", "/api/admin/devices/999", {}],
  ["GET", "/api/admin/transactions"],
];
const STUDENT_ROUTES: [string, string, unknown?][] = [
  ["GET", "/api/student/me"],
  ["PUT", "/api/student/profile", {}],
  ["POST", "/api/student/borrow", {}],
  ["POST", "/api/student/return", {}],
  ["GET", "/api/student/transactions"],
];

before(async () => {
  app = await startTestApp();
  const admin = await adminClient(app);
  const first = await issueActiveCard(admin, "CT000001");
  const second = await issueActiveCard(admin, "DT000002");
  const studentMustChange = new Client(app.url);
  await studentMustChange.post("/api/student/login", { code: "CT000001", pin: first.pin });
  // A second admin account still on its seeded password.
  await app.ctx.admins.create("admin2", await hashPassword(ADMIN_PASSWORD));
  const adminMustChange = new Client(app.url);
  await adminMustChange.post("/api/admin/login", { username: "admin2", password: ADMIN_PASSWORD });
  clients = {
    anonymous: new Client(app.url), adminMustChange, admin, studentMustChange,
    student: await studentClient(app, "DT000002", second.pin),
  };
});
after(async () => { await app.close(); });

async function statusOf(who: keyof typeof clients, [method, path, body]: [string, string, unknown?]) {
  return (await clients[who].call(method, path, body)).status;
}

test("anonymous gets 401 on every protected route", async () => {
  for (const route of [...ADMIN_ROUTES, ...STUDENT_ROUTES, ["POST", "/api/student/pin", {}] as [string, string, unknown], ["GET", "/api/devices"] as [string, string]]) {
    assert.equal(await statusOf("anonymous", route), 401, route.join(" "));
  }
});

test("admin routes: only an admin past the password change gets through", async () => {
  for (const route of ADMIN_ROUTES) {
    const name = route.slice(0, 2).join(" ");
    assert.ok(![401, 403].includes(await statusOf("admin", route)), `admin: ${name}`);
    const pending = await clients.adminMustChange.call(route[0], route[1], route[2]);
    assert.deepEqual([pending.status, pending.body.code], [403, "PASSWORD_CHANGE_REQUIRED"], name);
    assert.equal(await statusOf("student", route), 403, `student: ${name}`);
    assert.equal(await statusOf("studentMustChange", route), 403, `student before PIN change: ${name}`);
  }
});

test("student routes: only a student past the PIN change gets through", async () => {
  for (const route of STUDENT_ROUTES) {
    const name = route.slice(0, 2).join(" ");
    assert.ok(![401, 403].includes(await statusOf("student", route)), `student: ${name}`);
    const pending = await clients.studentMustChange.call(route[0], route[1], route[2]);
    assert.deepEqual([pending.status, pending.body.code], [403, "PIN_CHANGE_REQUIRED"], name);
    assert.equal(await statusOf("admin", route), 403, `admin: ${name}`);
    assert.equal(await statusOf("adminMustChange", route), 403, `admin before password change: ${name}`);
  }
  assert.equal(await statusOf("admin", ["POST", "/api/student/pin", {}]), 403);
});

test("device list is open to signed-in users past the forced change, and hides archived devices", async () => {
  for (const who of ["admin", "student"] as const) assert.equal(await statusOf(who, ["GET", "/api/devices"]), 200, who);
  for (const who of ["studentMustChange", "adminMustChange"] as const) assert.equal(await statusOf(who, ["GET", "/api/devices"]), 403, who);
  const devices = (await clients.admin.get("/api/admin/devices")).body;
  await clients.admin.patch(`/api/admin/devices/${devices[0].id}`, { archived: true });
  const visible = (await clients.student.get("/api/devices")).body;
  assert.equal(visible.some((device: any) => device.id === devices[0].id), false);
});

test("other hosts and cross-origin requests are refused", async () => {
  const cross = await clients.admin.call("GET", "/api/admin/overview", undefined, { Origin: "http://evil.example" });
  assert.equal(cross.status, 403);
  const status = await new Promise<number>((resolve, reject) => {
    const url = new URL(app.url);
    request({ host: url.hostname, port: url.port, path: "/api/auth/me", headers: { Host: "attacker.example" } },
      (response) => { response.resume(); resolve(response.statusCode!); }).on("error", reject).end();
  });
  assert.equal(status, 403);
});

test("logging in again replaces the previous session", async () => {
  const browser = new Client(app.url);
  await browser.post("/api/admin/login", { username: "admin", password: "changed-admin-password" });
  const oldCookie = (browser as any).cookie as string;
  await browser.post("/api/admin/login", { username: "admin", password: "changed-admin-password" });
  const stale = await new Client(app.url).call("GET", "/api/auth/me", undefined, { Cookie: oldCookie });
  assert.equal(stale.status, 401);
  assert.equal((await browser.get("/api/auth/me")).status, 200);
});

test("ids must be plain decimal numbers", async () => {
  for (const id of ["1e3", "0x10", " 5", "-1", "0"]) {
    assert.equal((await clients.admin.patch(`/api/admin/devices/${encodeURIComponent(id)}`, { name: "x" })).status, 400, id);
  }
});

test("logout ends the session", async () => {
  const student = new Client(app.url);
  const login = await student.post("/api/admin/login", { username: "admin", password: "changed-admin-password" });
  assert.equal(login.status, 200);
  assert.equal((await student.get("/api/auth/me")).body.role, "ADMIN");
  await student.post("/api/auth/logout");
  assert.equal((await student.get("/api/auth/me")).status, 401);
});
