import { RowDataPacket } from "mysql2/promise";
import { Db, inTransaction } from "../db/pool";
import { isDuplicate } from "../db/mysql-errors";
import { AppError } from "../errors";

export interface Device {
  id: number;
  cardCode: string;
  name: string;
  total: number;
  available: number;
  archived: boolean;
}

const DEVICE_CODE = /^[A-Z0-9]{4}$/;

export function deviceCode(value: unknown): string {
  if (typeof value !== "string" || !DEVICE_CODE.test(value)) {
    throw new AppError(400, "INVALID_DEVICE_CODE", "Mã trên thẻ phải gồm đúng 4 ký tự A-Z hoặc 0-9");
  }
  return value;
}

export function deviceName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 100) throw new AppError(400, "INVALID_NAME", "Tên thiết bị phải có từ 1 đến 100 ký tự");
  return name;
}

export function deviceTotal(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 10_000) {
    throw new AppError(400, "INVALID_TOTAL", "Số lượng phải là số nguyên từ 0 đến 10000");
  }
  return value as number;
}

export class DevicesRepository {
  constructor(private readonly db: Db) {}

  async list(options: { includeArchived: boolean }): Promise<Device[]> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT id, card_code, name, total, available, archived_at FROM devices
       ${options.includeArchived ? "" : "WHERE archived_at IS NULL"} ORDER BY name, id`);
    return rows.map(toDevice);
  }

  async get(id: number): Promise<Device | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT id, card_code, name, total, available, archived_at FROM devices WHERE id = ?", [id]);
    return rows[0] ? toDevice(rows[0]) : null;
  }

  async create(input: { cardCode: unknown; name: unknown; total: unknown }): Promise<number> {
    const cardCode = deviceCode(input.cardCode);
    const total = deviceTotal(input.total);
    try {
      const [result] = await this.db.query<any>(
        "INSERT INTO devices (card_code, name, total, available) VALUES (?, ?, ?, ?)",
        [cardCode, deviceName(input.name), total, total]);
      return result.insertId;
    } catch (error) {
      if (isDuplicate(error)) throw new AppError(409, "DEVICE_EXISTS", "Mã thiết bị trên thẻ đã được dùng");
      throw error;
    }
  }

  /** Changing the total keeps the number on loan; it cannot go below what is currently lent out. */
  async update(id: number, changes: { name?: unknown; total?: unknown; archived?: unknown }): Promise<Device> {
    return inTransaction(this.db, async (connection) => {
      const [rows] = await connection.query<RowDataPacket[]>(
        "SELECT id, card_code, name, total, available, archived_at FROM devices WHERE id = ? FOR UPDATE", [id]);
      if (!rows[0]) throw new AppError(404, "DEVICE_NOT_FOUND", "Không tìm thấy thiết bị");
      const device = toDevice(rows[0]);
      const name = changes.name === undefined ? device.name : deviceName(changes.name);
      const total = changes.total === undefined ? device.total : deviceTotal(changes.total);
      const onLoan = device.total - device.available;
      if (total < onLoan) {
        throw new AppError(409, "TOTAL_BELOW_ON_LOAN", `Đang có ${onLoan} thiết bị được mượn; tổng số không thể nhỏ hơn`);
      }
      if (changes.archived !== undefined && typeof changes.archived !== "boolean") {
        throw new AppError(400, "INVALID_ARCHIVED", "Trạng thái ngừng cho mượn không hợp lệ");
      }
      const archived = changes.archived === undefined ? device.archived : changes.archived;
      await connection.query(
        "UPDATE devices SET name = ?, total = ?, available = ?, archived_at = ? WHERE id = ?",
        [name, total, total - onLoan, archived ? (device.archived ? rows[0].archived_at : new Date()) : null, id]);
      return { ...device, name, total, available: total - onLoan, archived };
    });
  }
}

function toDevice(row: RowDataPacket): Device {
  return {
    id: row.id, cardCode: row.card_code, name: row.name,
    total: row.total, available: row.available, archived: row.archived_at !== null,
  };
}
