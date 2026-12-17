import { STUDENT_CODE } from "./repositories/students-repository";

/** Runtime settings read once from the environment; secrets never get default values. */
export interface AppConfig {
  /** Master secret for per-card admin keys: HMAC-SHA256(master, studentCode)[0..15]. */
  cardMasterKey: Buffer;
  /** Host names (without port) the API answers to; anything else is refused. */
  allowedHosts: string[];
  sessionTtlMs: number;
  /** Set when the site is served over HTTPS, so the session cookie is never sent in clear. */
  cookieSecure: boolean;
  /** Consecutive wrong PINs before a student code is locked until an admin unblocks the card. */
  studentLock: { maxFailures: number };
  adminLock: { maxFailures: number; lockMs: number };
  /** Queue a mail with the card details for the student when a card is issued or its PIN reset. */
  mailEnabled?: boolean;
}

/** SMTP settings for the card mail job; null when SMTP_HOST is not set. */
export interface MailConfig {
  host: string;
  port: number;
  secure: boolean;
  /** Refuse to send unless the server upgrades to TLS (STARTTLS); the mail carries a PIN. */
  requireTls: boolean;
  user?: string;
  pass?: string;
  from: string;
  /** Address of the web app, written in the mail. */
  publicUrl: string;
  pollMs: number;
}

export interface ServerConfig extends AppConfig {
  port: number;
  databaseUrl: string;
  adminUsername: string;
  adminPassword: string;
  cardServiceUrl: string;
  cardServiceToken: string;
  mail: MailConfig | null;
}

export const DEFAULT_LOCKS = {
  // The card allows 3 wrong PINs; stopping at 2 means the backend never spends its last try.
  studentLock: { maxFailures: 2 },
  adminLock: { maxFailures: 5, lockMs: 5 * 60_000 },
};

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required (see .env.example)`);
  return value;
}

export function masterKey(value: string): Buffer {
  if (!/^[0-9a-fA-F]{64,128}$/.test(value)) {
    throw new Error("CARD_MASTER_KEY must be 64 to 128 hex characters (32 to 64 random bytes)");
  }
  return Buffer.from(value, "hex");
}

/** Hosts that only catch mail locally (Mailpit in compose, or one on this machine): no TLS needed. */
const LOCAL_MAIL_HOSTS = new Set(["mailpit", "localhost", "127.0.0.1", "::1"]);

/** Empty strings from compose (`${X:-}`) count as unset. */
const setting = (env: NodeJS.ProcessEnv, name: string) => env[name]?.trim() || undefined;

function mailConfig(env: NodeJS.ProcessEnv): MailConfig | null {
  const host = setting(env, "SMTP_HOST");
  if (!host) return null;
  const port = Number(setting(env, "SMTP_PORT") ?? 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a TCP port");
  const pollSeconds = Number(setting(env, "MAIL_POLL_SECONDS") ?? 5);
  // setInterval treats anything above ~24.8 days as 1 ms, so keep it to an hour.
  if (!Number.isFinite(pollSeconds) || pollSeconds < 1 || pollSeconds > 3600) {
    throw new Error("MAIL_POLL_SECONDS must be between 1 and 3600");
  }
  const secure = setting(env, "SMTP_SECURE") === "true";
  const requireTlsSetting = setting(env, "SMTP_REQUIRE_TLS");
  return {
    host, port, secure,
    requireTls: !secure && (requireTlsSetting ? requireTlsSetting === "true" : !LOCAL_MAIL_HOSTS.has(host.toLowerCase())),
    user: setting(env, "SMTP_USER"),
    pass: env.SMTP_PASSWORD || undefined,
    from: setting(env, "MAIL_FROM") ?? "Lab Card <no-reply@actvn.edu.vn>",
    publicUrl: (setting(env, "PUBLIC_URL") ?? `http://localhost:${setting(env, "WEB_PORT") ?? 3456}`).replace(/\/+$/, ""),
    pollMs: pollSeconds * 1000,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const adminPassword = required(env, "ADMIN_PASSWORD");
  if (adminPassword.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters");
  const cardServiceToken = required(env, "CARD_SERVICE_TOKEN");
  if (cardServiceToken.length < 24) throw new Error("CARD_SERVICE_TOKEN must be at least 24 characters");
  const adminUsername = (env.ADMIN_USERNAME ?? "admin").trim();
  // Same shape the admins table accepts; and the single login form treats anything shaped like a
  // student code as a student login, so such a name could never sign in as admin.
  if (!/^[A-Za-z0-9_.-]{3,64}$/.test(adminUsername) || STUDENT_CODE.test(adminUsername.toUpperCase())) {
    throw new Error("ADMIN_USERNAME must be 3-64 of A-Z a-z 0-9 _ . - and must not look like a student code (CT/DT/AT + 6 digits)");
  }
  const port = Number(env.PORT ?? 3456);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a TCP port");
  return {
    port,
    databaseUrl: required(env, "DATABASE_URL"),
    adminUsername,
    adminPassword,
    cardServiceUrl: required(env, "CARD_SERVICE_URL").replace(/\/+$/, ""),
    cardServiceToken,
    cardMasterKey: masterKey(required(env, "CARD_MASTER_KEY")),
    allowedHosts: (env.ALLOWED_HOSTS ?? "localhost,127.0.0.1,[::1]").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean),
    sessionTtlMs: 15 * 60_000,
    cookieSecure: env.COOKIE_SECURE === "true",
    mail: mailConfig(env),
    mailEnabled: Boolean(setting(env, "SMTP_HOST")),
    ...DEFAULT_LOCKS,
  };
}
