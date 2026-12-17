import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { PoolConnection, RowDataPacket } from "mysql2/promise";
import { Db, inTransaction } from "../db/pool";

export type CardMailKind = "ISSUED" | "PIN_RESET";
export type CardMailStatus = "PENDING" | "SENT" | "FAILED";

/** What the admin sees for a card's latest mail. */
export interface CardMailInfo { status: CardMailStatus; email: string; error: string | null; updatedAt: Date }

export interface DueCardMail {
  id: number;
  cardId: string;
  cardStatus: string;
  cardCreatedAt: Date;
  studentCode: string;
  studentName: string;
  email: string;
  kind: CardMailKind;
  pin: string;
  /** Attempts including the one about to be made. */
  attempts: number;
}

export const STUDENT_MAIL_DOMAIN = "actvn.edu.vn";

export function studentEmail(code: string): string {
  return `${code.toLowerCase()}@${STUDENT_MAIL_DOMAIN}`;
}

/** Key that seals PINs waiting in the outbox; derived from the master key so it survives restarts. */
export function outboxKey(masterKey: Buffer): Buffer {
  return createHmac("sha256", masterKey).update("smartcard/card-mail-outbox").digest();
}

/**
 * A claimed mail is not handed out again for this long, even if the process dies mid-send. It must
 * cover a whole batch (the job's BATCH mails at up to ~40 s of SMTP timeouts each).
 */
const CLAIM_LEASE_MS = 5 * 60_000;
const ERROR_LENGTH = 300;

/** Drops the mails still waiting for a card (their PIN is stale or the card is gone) and wipes the PIN. */
export async function cancelPendingMails(connection: Db | PoolConnection, cardId: string, reason: string): Promise<void> {
  await connection.query("UPDATE card_mails SET status = 'FAILED', pin_sealed = NULL, last_error = ? WHERE card_id = ? AND status = 'PENDING'",
    [reason, cardId]);
}

/** Queue of card mails in MySQL. The PIN is sealed with AES-256-GCM and wiped once the mail is done. */
export class CardMailOutbox {
  constructor(private readonly db: Db, private readonly key: Buffer) {}

  /** Queues a mail; a mail still waiting for the same card carries an older PIN, so it is dropped. */
  async enqueue(cardId: string, studentCode: string, kind: CardMailKind, pin: string): Promise<{ email: string }> {
    const email = studentEmail(studentCode);
    await inTransaction(this.db, async (connection) => {
      await cancelPendingMails(connection, cardId, "Đã có thư mới thay thế");
      await connection.query("INSERT INTO card_mails (card_id, email, kind, pin_sealed) VALUES (?, ?, ?, ?)",
        [cardId, email, kind, this.seal(pin, cardId)]);
    });
    return { email };
  }

  /**
   * Takes up to `limit` due mails and leases them, so another tick or process skips them. A row
   * that already used `maxAttempts` (a crash loop) or whose PIN does not open is failed here on its
   * own, so it can never block the rows behind it.
   */
  async claimDue(limit: number, maxAttempts: number): Promise<{ due: DueCardMail[]; dropped: number }> {
    return inTransaction(this.db, async (connection) => {
      const [rows] = await connection.query<RowDataPacket[]>(
        `SELECT m.id, m.card_id, m.email, m.kind, m.pin_sealed, m.attempts, c.status AS card_status,
           c.created_at AS card_created_at, c.student_code, s.full_name
         FROM card_mails m JOIN cards c ON c.id = m.card_id JOIN students s ON s.code = c.student_code
         WHERE m.status = 'PENDING' AND m.next_attempt_at <= NOW(3)
         ORDER BY m.id LIMIT ? FOR UPDATE OF m SKIP LOCKED`, [limit]);
      const due: DueCardMail[] = [];
      let dropped = 0;
      const drop = async (id: number, reason: string) => {
        dropped += 1;
        await connection.query("UPDATE card_mails SET status = 'FAILED', pin_sealed = NULL, last_error = ? WHERE id = ?", [reason, id]);
      };
      for (const row of rows) {
        if (row.attempts >= maxAttempts) { await drop(row.id, "Đã thử quá số lần cho phép"); continue; }
        let pin: string;
        try {
          pin = this.open(row.pin_sealed, row.card_id);
        } catch {
          await drop(row.id, "Không giải mã được PIN (khóa CARD_MASTER_KEY đã đổi?)");
          continue;
        }
        due.push({
          id: row.id, cardId: row.card_id, cardStatus: row.card_status, cardCreatedAt: row.card_created_at,
          studentCode: row.student_code, studentName: row.full_name, email: row.email, kind: row.kind,
          pin, attempts: row.attempts + 1,
        });
      }
      if (due.length) {
        await connection.query(
          "UPDATE card_mails SET attempts = attempts + 1, next_attempt_at = NOW(3) + INTERVAL ? MICROSECOND WHERE id IN (?)",
          [CLAIM_LEASE_MS * 1000, due.map((mail) => mail.id)]);
      }
      return { due, dropped };
    });
  }

  /** Still waiting? A newer mail for the card, or a removal, cancels it while it is leased. */
  async isPending(id: number): Promise<boolean> {
    const [rows] = await this.db.query<RowDataPacket[]>("SELECT 1 FROM card_mails WHERE id = ? AND status = 'PENDING'", [id]);
    return rows.length > 0;
  }

  /** Only a mail still PENDING becomes SENT: one cancelled meanwhile keeps its state. */
  async markSent(id: number): Promise<void> {
    await this.db.query("UPDATE card_mails SET status = 'SENT', pin_sealed = NULL, last_error = NULL WHERE id = ? AND status = 'PENDING'", [id]);
  }

  async markFailed(id: number, error: string): Promise<void> {
    await this.db.query("UPDATE card_mails SET status = 'FAILED', pin_sealed = NULL, last_error = ? WHERE id = ? AND status = 'PENDING'",
      [error.slice(0, ERROR_LENGTH), id]);
  }

  async reschedule(id: number, error: string, delayMs: number): Promise<void> {
    await this.db.query(
      "UPDATE card_mails SET last_error = ?, next_attempt_at = NOW(3) + INTERVAL ? MICROSECOND WHERE id = ? AND status = 'PENDING'",
      [error.slice(0, ERROR_LENGTH), delayMs * 1000, id]);
  }

  /** The newest mail of each card. */
  async latestByCard(): Promise<Map<string, CardMailInfo>> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT m.card_id, m.status, m.email, m.last_error, m.updated_at FROM card_mails m
       JOIN (SELECT card_id, MAX(id) AS id FROM card_mails GROUP BY card_id) latest ON latest.id = m.id`);
    return new Map(rows.map((row) => [row.card_id as string,
      { status: row.status, email: row.email, error: row.last_error, updatedAt: row.updated_at }]));
  }

  /** The card id is the AAD: a sealed PIN copied to another card's row does not open. */
  private seal(pin: string, cardId: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(cardId, "ascii"));
    const data = Buffer.concat([cipher.update(pin, "ascii"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
  }

  private open(sealed: Buffer, cardId: string): string {
    const decipher = createDecipheriv("aes-256-gcm", this.key, sealed.subarray(0, 12));
    decipher.setAAD(Buffer.from(cardId, "ascii"));
    decipher.setAuthTag(sealed.subarray(12, 28));
    return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString("ascii");
  }
}
