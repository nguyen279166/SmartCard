import { RowDataPacket } from "mysql2/promise";
import { Db } from "../db/pool";

/**
 * Failed student logins per code. It is checked before the card is touched, so guessing a PIN
 * cannot burn the card's own 3 tries faster than the lock allows.
 */
export class LoginAttemptsRepository {
  constructor(private readonly db: Db) {}

  async lockedUntil(studentCode: string): Promise<Date | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT locked_until FROM login_attempts WHERE student_code = ? AND locked_until > NOW(3)", [studentCode]);
    return rows[0] ? rows[0].locked_until : null;
  }

  /** Counts a failure; on reaching maxFailures, locks for lockMs and starts counting again. */
  async recordFailure(studentCode: string, maxFailures: number, lockMs: number): Promise<Date | null> {
    await this.db.query(`INSERT INTO login_attempts (student_code, failed_count) VALUES (?, 1)
      ON DUPLICATE KEY UPDATE failed_count = failed_count + 1`, [studentCode]);
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT failed_count FROM login_attempts WHERE student_code = ?", [studentCode]);
    if (rows[0].failed_count < maxFailures) return null;
    const until = new Date(Date.now() + lockMs);
    await this.db.query("UPDATE login_attempts SET failed_count = 0, locked_until = ? WHERE student_code = ?",
      [until, studentCode]);
    return until;
  }

  async reset(studentCode: string): Promise<void> {
    await this.db.query("DELETE FROM login_attempts WHERE student_code = ?", [studentCode]);
  }
}
