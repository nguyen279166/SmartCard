import { RowDataPacket } from "mysql2/promise";
import { Db } from "../db/pool";

export interface Admin {
  id: number;
  username: string;
  passwordHash: string;
  mustChangePassword: boolean;
}

export class AdminsRepository {
  constructor(private readonly db: Db) {}

  async count(): Promise<number> {
    const [[row]] = await this.db.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM admins");
    return Number(row.total);
  }

  /** Admin names the login form would send to the student login (only possible for rows made before that rule). */
  async studentShapedUsernames(): Promise<string[]> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT username FROM admins WHERE REGEXP_LIKE(username, '^(CT|DT|AT)[0-9]{6}$', 'i') ORDER BY username");
    return rows.map((row) => String(row.username));
  }

  /** New admins must change the seeded password at first login. */
  async create(username: string, passwordHash: string): Promise<void> {
    await this.db.query("INSERT INTO admins (username, password_hash, must_change_password) VALUES (?, ?, 1)",
      [username, passwordHash]);
  }

  async findByUsername(username: string): Promise<Admin | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT id, username, password_hash, must_change_password FROM admins WHERE username = ?", [username]);
    return rows[0] ? toAdmin(rows[0]) : null;
  }

  async get(id: number): Promise<Admin | null> {
    const [rows] = await this.db.query<RowDataPacket[]>(
      "SELECT id, username, password_hash, must_change_password FROM admins WHERE id = ?", [id]);
    return rows[0] ? toAdmin(rows[0]) : null;
  }

  async setPassword(id: number, passwordHash: string): Promise<void> {
    await this.db.query("UPDATE admins SET password_hash = ?, must_change_password = 0 WHERE id = ?", [passwordHash, id]);
  }
}

function toAdmin(row: RowDataPacket): Admin {
  return {
    id: row.id, username: row.username, passwordHash: row.password_hash,
    mustChangePassword: row.must_change_password === 1,
  };
}
