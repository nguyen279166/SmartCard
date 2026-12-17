import { AddressInfo } from "node:net";
import { Server } from "node:http";
import { buildContext, AppContext } from "../../src/app-context";
import { createApp } from "../../src/app";
import { hashPassword } from "../../src/auth/password-hash";
import { AppConfig, DEFAULT_LOCKS } from "../../src/config";
import { FakeCardGateway } from "./fake-card-gateway";
import { freshDatabase, TestDatabase } from "./test-database";

export const ADMIN_PASSWORD = "seeded-admin-password";
export const NEW_ADMIN_PASSWORD = "changed-admin-password";

export interface TestApp {
  url: string;
  ctx: AppContext;
  card: FakeCardGateway;
  database: TestDatabase;
  close(): Promise<void>;
}

/** The real app on a random port, over a fresh MySQL database, with a fake card at the HTTP boundary. */
export async function startTestApp(config: Partial<AppConfig> = {}): Promise<TestApp> {
  const database = await freshDatabase();
  const card = new FakeCardGateway();
  const ctx = buildContext(database.db, card, {
    cardMasterKey: Buffer.alloc(32, 7),
    allowedHosts: ["127.0.0.1", "localhost"],
    sessionTtlMs: 60_000,
    cookieSecure: false,
    ...DEFAULT_LOCKS,
    ...config,
  });
  await ctx.admins.create("admin", await hashPassword(ADMIN_PASSWORD));
  const server: Server = await new Promise((resolve) => {
    const listening = createApp(ctx).listen(0, "127.0.0.1", () => resolve(listening));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ctx, card, database,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await database.drop();
    },
  };
}

/** A browser-like client: keeps the session cookie between calls. */
export class Client {
  private cookie = "";

  constructor(private readonly base: string) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(this.base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = response.headers.getSetCookie().at(-1);
    if (set) {
      const pair = set.split(";")[0];
      this.cookie = pair.endsWith("=") ? "" : pair;
    }
    return { status: response.status, body: await response.json().catch(() => null) as any };
  }

  get = (path: string) => this.call("GET", path);
  post = (path: string, body: unknown = {}) => this.call("POST", path, body);
  patch = (path: string, body: unknown) => this.call("PATCH", path, body);
  put = (path: string, body: unknown) => this.call("PUT", path, body);
  delete = (path: string) => this.call("DELETE", path);
}

/** An admin client past the forced password change. */
export async function adminClient(app: TestApp): Promise<Client> {
  const admin = new Client(app.url);
  await admin.post("/api/admin/login", { username: "admin", password: ADMIN_PASSWORD });
  const changed = await admin.post("/api/admin/password", { currentPassword: ADMIN_PASSWORD, newPassword: NEW_ADMIN_PASSWORD });
  if (changed.status !== 200) {
    await admin.post("/api/admin/login", { username: "admin", password: NEW_ADMIN_PASSWORD });
  }
  return admin;
}

/** Creates a student with an active card; returns the default PIN. */
export async function issueActiveCard(admin: Client, code: string, fullName = "Sinh viên thử"): Promise<{ cardId: string; pin: string }> {
  await admin.post("/api/admin/students", { code, fullName });
  const issued = await admin.post(`/api/admin/students/${code}/card`);
  await admin.patch(`/api/admin/cards/${issued.body.card.id}`, { status: "ACTIVE" });
  return { cardId: issued.body.card.id, pin: issued.body.defaultPin };
}

/** A student client logged in and past the forced PIN change; returns the new PIN too. */
export async function studentClient(app: TestApp, code: string, defaultPin: string, newPin = "246810") {
  const student = new Client(app.url);
  await student.post("/api/student/login", { code, pin: defaultPin });
  await student.post("/api/student/pin", { currentPin: defaultPin, newPin });
  return student;
}
