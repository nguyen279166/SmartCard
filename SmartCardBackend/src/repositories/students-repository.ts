import { RowDataPacket } from "mysql2/promise";
import { Db } from "../db/pool";
import { isCheckViolation, isDuplicate, Page, PAGE_SIZE, pageNumber } from "../db/mysql-errors";
import { AppError } from "../errors";

export const STUDENT_CODE = /^(CT|DT|AT)[0-9]{6}$/;

export interface Student {
  code: string;
  fullName: string;
  createdAt: Date;
}

/** Normalises and validates a student name; the DB repeats the non-blank check. */
export function studentName(value: unknown): string {
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 100) throw new AppError(400, "INVALID_NAME", "Họ tên phải có từ 1 đến 100 ký tự");
  return name;
}

export function studentCode(value: unknown): string {
  if (typeof value !== "string" || !STUDENT_CODE.test(value)) {
    throw new AppError(400, "INVALID_STUDENT_CODE", "Mã sinh viên phải là CT, DT hoặc AT và 6 chữ số, ví dụ CT050123");
  }
  return value;
}

export class StudentsRepository {
  constructor(private readonly db: Db) {}

  async create(code: string, fullName: string): Promise<void> {
    const name = studentName(fullName);
    try {
      await this.db.query("INSERT INTO students (code, full_name) VALUES (?, ?)", [studentCode(code), name]);
    } catch (error) {
      if (isDuplicate(error)) throw new AppError(409, "STUDENT_EXISTS", "Mã sinh viên đã tồn tại");
      if (isCheckViolation(error, "students_code_format")) {
        throw new AppError(400, "INVALID_STUDENT_CODE", "Mã sinh viên không hợp lệ");
      }
      throw error;
    }
  }

  async get(code: string): Promise<Student | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT code, full_name, created_at FROM students WHERE code = ?", [code]);
    return rows[0] ? toStudent(rows[0]) : null;
  }

  async list(options: { search?: string; page?: unknown }): Promise<Page<Student>> {
    const page = pageNumber(options.page);
    const search = (options.search ?? "").trim().slice(0, 100);
    const where = search ? "WHERE CONVERT(code USING utf8mb4) LIKE ? OR full_name LIKE ?" : "";
    const escaped = search.replace(/[\\%_]/g, (char) => `\\${char}`);
    const params = search ? [`%${escaped.toUpperCase()}%`, `%${escaped}%`] : [];
    const [rows] = await this.db.query<RowDataPacket[]>(
      `SELECT code, full_name, created_at FROM students ${where} ORDER BY code LIMIT ? OFFSET ?`,
      [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]);
    const [[count]] = await this.db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM students ${where}`, params);
    return { items: rows.map(toStudent), total: Number(count.total), page, pageSize: PAGE_SIZE };
  }

  async rename(code: string, fullName: string): Promise<void> {
    const [result] = await this.db.query<any>("UPDATE students SET full_name = ? WHERE code = ?", [studentName(fullName), code]);
    if (result.affectedRows === 0) throw new AppError(404, "STUDENT_NOT_FOUND", "Không tìm thấy sinh viên");
  }

  async count(): Promise<number> {
    const [[row]] = await this.db.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM students");
    return Number(row.total);
  }
}

function toStudent(row: RowDataPacket): Student {
  return { code: row.code, fullName: row.full_name, createdAt: row.created_at };
}
