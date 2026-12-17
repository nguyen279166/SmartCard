import { RowDataPacket } from "mysql2/promise";
import { Db } from "../db/pool";
import { Page, PAGE_SIZE, pageNumber } from "../db/mysql-errors";

export interface TransactionView {
  id: string;
  action: "BORROW" | "RETURN";
  cardId: string;
  studentCode: string;
  studentName: string;
  deviceId: number;
  deviceName: string;
  cardCode: string;
  counter: number;
  signatureValid: boolean;
  createdAt: Date;
}

export class TransactionsRepository {
  constructor(private readonly db: Db) {}

  async list(filter: { studentCode?: string; deviceId?: number; page?: unknown }): Promise<Page<TransactionView>> {
    const page = pageNumber(filter.page);
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.studentCode) {
      conditions.push("t.student_code = ?");
      params.push(filter.studentCode);
    }
    if (filter.deviceId) {
      conditions.push("t.device_id = ?");
      params.push(filter.deviceId);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT t.id, t.action, t.card_id, t.student_code, s.full_name, t.device_id, d.name, d.card_code,
              t.counter, t.signature_valid, t.created_at
       FROM transactions t JOIN students s ON s.code = t.student_code JOIN devices d ON d.id = t.device_id
       ${where} ORDER BY t.created_at DESC, t.counter DESC LIMIT ? OFFSET ?`,
      [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    const [[count]] = await this.db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM transactions t ${where}`, params);
    return {
      items: rows.map((row) => ({
        id: row.id, action: row.action, cardId: row.card_id, studentCode: row.student_code, studentName: row.full_name,
        deviceId: row.device_id, deviceName: row.name, cardCode: row.card_code, counter: row.counter,
        signatureValid: row.signature_valid === 1, createdAt: row.created_at,
      })),
      total: Number(count.total), page, pageSize: PAGE_SIZE,
    };
  }
}
