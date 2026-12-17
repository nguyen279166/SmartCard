import { RowDataPacket } from "mysql2/promise";
import { Db } from "../db/pool";
import { isDuplicate } from "../db/mysql-errors";
import { AppError } from "../errors";

export type CardStatus = "ACTIVE" | "DISABLED" | "REMOVED";

export interface Card {
  id: string;
  studentCode: string;
  studentName: string;
  instanceAid: string;
  publicKey: string;
  counter: number;
  status: CardStatus;
  createdAt: Date;
  removedAt: Date | null;
}

const SELECT = `SELECT c.id, c.student_code, s.full_name, c.instance_aid, c.public_key, c.counter, c.status,
  c.created_at, c.removed_at FROM cards c JOIN students s ON s.code = c.student_code`;

export class CardsRepository {
  constructor(private readonly db: Db) {}

  /** New cards are ACTIVE (the one-time default PIN guards them); the column default is not used. */
  async create(card: { id: string; studentCode: string; instanceAid: string; publicKey: string; counter: number }): Promise<void> {
    try {
      await this.db.query(
        "INSERT INTO cards (id, student_code, instance_aid, public_key, counter, status) VALUES (?, ?, ?, ?, ?, 'ACTIVE')",
        [card.id, card.studentCode, card.instanceAid, card.publicKey.toLowerCase(), card.counter]);
    } catch (error) {
      if (isDuplicate(error)) {
        const reason = String((error as Error).message).includes("public_key") ? "CARD_KEY_IN_USE" : "STUDENT_HAS_CARD";
        throw new AppError(409, reason, reason === "STUDENT_HAS_CARD"
          ? "Sinh viên đã có thẻ chưa gỡ. Hãy gỡ thẻ cũ trước."
          : "Khóa công khai của thẻ đã được dùng cho thẻ khác.");
      }
      throw error;
    }
  }

  async get(id: string): Promise<Card | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(`${SELECT} WHERE c.id = ?`, [id]);
    return rows[0] ? toCard(rows[0]) : null;
  }

  async currentForStudent(studentCode: string): Promise<Card | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(`${SELECT} WHERE c.current_student = ?`, [studentCode]);
    return rows[0] ? toCard(rows[0]) : null;
  }

  async list(): Promise<Card[]> {
    const [rows] = await this.db.query<RowDataPacket[]>(`${SELECT} ORDER BY c.status = 'REMOVED', c.created_at DESC`);
    return rows.map(toCard);
  }

  async setStatus(id: string, status: "ACTIVE" | "DISABLED"): Promise<void> {
    const [result] = await this.db.query<any>("UPDATE cards SET status = ? WHERE id = ? AND status <> 'REMOVED'", [status, id]);
    if (result.affectedRows === 0) throw new AppError(404, "CARD_NOT_FOUND", "Không tìm thấy thẻ đang dùng");
  }

  async markRemoved(id: string): Promise<void> {
    const [result] = await this.db.query<any>(
      "UPDATE cards SET status = 'REMOVED', removed_at = NOW(3) WHERE id = ? AND status <> 'REMOVED'", [id]);
    if (result.affectedRows === 0) throw new AppError(404, "CARD_NOT_FOUND", "Không tìm thấy thẻ đang dùng");
  }

  async countByStatus(): Promise<Record<CardStatus, number>> {
    const [rows] = await this.db.query<RowDataPacket[]>("SELECT status, COUNT(*) AS total FROM cards GROUP BY status");
    const counts: Record<CardStatus, number> = { ACTIVE: 0, DISABLED: 0, REMOVED: 0 };
    for (const row of rows) counts[row.status as CardStatus] = Number(row.total);
    return counts;
  }
}

function toCard(row: RowDataPacket): Card {
  return {
    id: row.id, studentCode: row.student_code, studentName: row.full_name, instanceAid: row.instance_aid,
    publicKey: row.public_key, counter: row.counter, status: row.status, createdAt: row.created_at, removedAt: row.removed_at,
  };
}
