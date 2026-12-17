import { RowDataPacket } from "mysql2/promise";
import { Db } from "../db/pool";

/**
 * Consecutive failed student logins per code, checked before the card is touched. The card blocks
 * itself after 3 wrong PINs, so the backend locks at maxFailures (2) and never sends the card its
 * last try: a timed lock would only delay an attacker blocking the card. A lock lasts until a
 * successful login, a newly issued card, or an admin unblock clears it.
 */
export class LoginAttemptsRepository {
  constructor(private readonly db: Db) {}

  async failures(studentCode: string): Promise<number> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT failed_count FROM login_attempts WHERE student_code = ?", [studentCode]);
    return rows[0] ? Number(rows[0].failed_count) : 0;
  }

  /** Counts one more failure and returns the new count. */
  async recordFailure(studentCode: string): Promise<number> {
    await this.db.query(`INSERT INTO login_attempts (student_code, failed_count) VALUES (?, 1)
      ON DUPLICATE KEY UPDATE failed_count = failed_count + 1`, [studentCode]);
    return this.failures(studentCode);
  }

  async reset(studentCode: string): Promise<void> {
    await this.db.query("DELETE FROM login_attempts WHERE student_code = ?", [studentCode]);
  }

  /** Codes that are locked now, newest first, for the admin overview. */
  async locked(maxFailures: number): Promise<{ studentCode: string; failedCount: number; lastFailedAt: Date }[]> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT student_code, failed_count, last_failed_at FROM login_attempts
       WHERE failed_count >= ? ORDER BY last_failed_at DESC LIMIT 100`, [maxFailures]);
    return rows.map((row) => ({ studentCode: row.student_code, failedCount: Number(row.failed_count), lastFailedAt: row.last_failed_at }));
  }
}
