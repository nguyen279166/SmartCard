import { randomBytes } from "node:crypto";
import { SealedPin } from "./pin-vault";

export interface AdminSession {
  role: "ADMIN";
  adminId: number;
  username: string;
  mustChangePassword: boolean;
}

export interface StudentSession {
  role: "STUDENT";
  studentCode: string;
  cardId: string;
  mustChangePin: boolean;
  pin: SealedPin;
}

export type Session = AdminSession | StudentSession;

interface Entry {
  session: Session;
  expiresAt: number;
}

/**
 * One session per login, kept in memory: enough for the single backend instance this project
 * runs, and a restart signs everyone out (which also forgets every held PIN). Expiry slides:
 * each authenticated request extends it by the TTL.
 */
export class SessionStore {
  private readonly entries = new Map<string, Entry>();

  private readonly now: () => number;
  /** Mark the cookie Secure (site served over HTTPS). */
  readonly secureCookie: boolean;

  constructor(private readonly ttlMs: number, options: { secureCookie?: boolean; now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
    this.secureCookie = options.secureCookie ?? false;
  }

  create(session: Session): string {
    this.sweep();
    const token = randomBytes(32).toString("hex");
    this.entries.set(token, { session, expiresAt: this.now() + this.ttlMs });
    return token;
  }

  /** Returns the live session and extends it; expired tokens are removed. */
  get(token: string | undefined): Session | undefined {
    if (!token) return undefined;
    const entry = this.entries.get(token);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(token);
      return undefined;
    }
    entry.expiresAt = this.now() + this.ttlMs;
    return entry.session;
  }

  destroy(token: string | undefined): void {
    if (token) this.entries.delete(token);
  }

  /** Ends every session that matches, e.g. all sessions of a card that was disabled. */
  destroyWhere(match: (session: Session) => boolean): void {
    for (const [token, entry] of this.entries) if (match(entry.session)) this.entries.delete(token);
  }

  get ttl(): number {
    return this.ttlMs;
  }

  private sweep(): void {
    const now = this.now();
    for (const [token, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(token);
  }
}
