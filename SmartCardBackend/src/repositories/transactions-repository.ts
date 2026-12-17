import { RowDataPacket } from "mysql2/promise";
import { PoolConnection } from "mysql2/promise";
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

/** The lab runs on Vietnam time (UTC+7, no daylight saving); the database stores UTC. */
const LAB_UTC_OFFSET_HOURS = 7;
const LAB_UTC_OFFSET_MS = LAB_UTC_OFFSET_HOURS * 3_600_000;
const DAY_MS = 86_400_000;
const TOP_DEVICES = 6;

export interface ActivityStats {
  daily: { date: string; borrows: number; returns: number }[];
  topDevices: { deviceId: number; name: string; borrows: number }[];
}

export class TransactionsRepository {
  constructor(private readonly db: Db) {}

  /** Units each device a card still holds according to the ledger (borrows minus returns). */
  async openLoans(cardId: string, connection: Db | PoolConnection = this.db): Promise<{ deviceId: number; cardCode: string; units: number }[]> {
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT t.device_id, d.card_code, SUM(IF(t.action = 'BORROW', 1, -1)) AS units
       FROM transactions t JOIN devices d ON d.id = t.device_id
       WHERE t.card_id = ? GROUP BY t.device_id, d.card_code HAVING units > 0`, [cardId]);
    return rows.map((row) => ({ deviceId: row.device_id, cardCode: row.card_code, units: Number(row.units) }));
  }

  /** Devices whose stock disagrees with the ledger: total - available should equal units on loan. */
  async stockMismatches(): Promise<{ deviceId: number; name: string; onLoanByStock: number; onLoanByLedger: number }[]> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT d.id, d.name, d.total - d.available AS by_stock, COALESCE(SUM(CASE t.action WHEN 'BORROW' THEN 1 WHEN 'RETURN' THEN -1 ELSE 0 END), 0) AS by_ledger
       FROM devices d LEFT JOIN transactions t ON t.device_id = d.id
       GROUP BY d.id, d.name, d.total, d.available HAVING by_stock <> by_ledger`);
    return rows.map((row) => ({
      deviceId: row.id, name: row.name, onLoanByStock: Number(row.by_stock), onLoanByLedger: Number(row.by_ledger),
    }));
  }

  /**
   * Borrows and returns per day over the last `days` days (today included), counted in the lab's
   * time zone, one row per day even when nothing happened; plus the most borrowed devices.
   */
  async activity(days: number, now: Date = new Date()): Promise<ActivityStats> {
    // Days as the lab sees them: shift UTC by the zone, then take the calendar date.
    const localToday = new Date(now.getTime() + LAB_UTC_OFFSET_MS);
    localToday.setUTCHours(0, 0, 0, 0);
    const firstDay = new Date(localToday.getTime() - (days - 1) * DAY_MS);
    const since = new Date(firstDay.getTime() - LAB_UTC_OFFSET_MS);
    const until = new Date(since.getTime() + days * DAY_MS);

    const [perDay] = await this.db.query<RowDataPacket[]>(
      `SELECT DATE_FORMAT(created_at + INTERVAL ? HOUR, '%Y-%m-%d') AS day, action, COUNT(*) AS n
       FROM transactions WHERE created_at >= ? AND created_at < ? GROUP BY day, action`, [LAB_UTC_OFFSET_HOURS, since, until]);
    const [top] = await this.db.query<RowDataPacket[]>(
      `SELECT d.id, d.name, COUNT(*) AS n FROM transactions t JOIN devices d ON d.id = t.device_id
       WHERE t.action = 'BORROW' AND t.created_at >= ? AND t.created_at < ?
       GROUP BY d.id, d.name ORDER BY n DESC, d.name LIMIT ?`, [since, until, TOP_DEVICES]);

    const daily = Array.from({ length: days }, (_, index) => ({
      date: new Date(firstDay.getTime() + index * DAY_MS).toISOString().slice(0, 10), borrows: 0, returns: 0,
    }));
    const byDate = new Map(daily.map((day) => [day.date, day]));
    for (const row of perDay) {
      const day = byDate.get(row.day);
      if (!day) continue; // cannot happen inside [since, until); kept as a guard
      if (row.action === "BORROW") day.borrows = Number(row.n); else day.returns = Number(row.n);
    }
    return { daily, topDevices: top.map((row) => ({ deviceId: row.id, name: row.name, borrows: Number(row.n) })) };
  }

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
