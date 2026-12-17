import "dotenv/config";
import { existsSync } from "node:fs";
import path from "node:path";
import express from "express";
import { buildContext } from "./app-context";
import { createApp } from "./app";
import { hashPassword } from "./auth/password-hash";
import { CardServiceClient } from "./card/card-service-client";
import { loadConfig } from "./config";
import { migrate } from "./db/migrate";
import { createPool, waitForDatabase } from "./db/pool";
import { AdminsRepository } from "./repositories/admins-repository";

/** First start: creates the admin from ADMIN_USERNAME/ADMIN_PASSWORD, who must change it at first login. */
async function seedAdmin(admins: AdminsRepository, username: string, password: string): Promise<void> {
  for (const name of await admins.studentShapedUsernames()) {
    console.warn(`Admin "${name}" looks like a student code, so the login form treats it as a student and it cannot sign in. `
      + `Rename it, e.g. UPDATE admins SET username = 'admin2' WHERE username = '${name}';`);
  }
  if ((await admins.count()) > 0) return;
  await admins.create(username, await hashPassword(password));
  console.log(`Created admin "${username}" from ADMIN_PASSWORD; it must be changed at first login.`);
}

async function main(): Promise<void> {
  const config = loadConfig();
  const db = createPool(config.databaseUrl);
  await waitForDatabase(db);
  const applied = await migrate(config.databaseUrl);
  if (applied.length) console.log(`Applied migrations: ${applied.join(", ")}`);
  const context = buildContext(db, new CardServiceClient(config.cardServiceUrl, config.cardServiceToken), config);
  await seedAdmin(context.admins, config.adminUsername, config.adminPassword);

  const app = createApp(context);
  // Outside Docker the backend can serve the built SPA itself (STATIC_DIR=../SmartCardWeb/dist).
  const staticDir = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : undefined;
  if (staticDir && existsSync(path.join(staticDir, "index.html"))) {
    app.use(express.static(staticDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(staticDir, "index.html")));
  }
  const server = app.listen(config.port, process.env.BIND_HOST ?? "127.0.0.1", () => {
    console.log(`Backend listening on ${process.env.BIND_HOST ?? "127.0.0.1"}:${config.port}`);
  });
  const stop = () => server.close(() => db.end().finally(() => process.exit(0)));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((error) => {
  console.error("Backend failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
