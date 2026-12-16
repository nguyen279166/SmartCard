import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Device, Transaction } from "./types";

interface RegisteredCard {
  cardId: string;
  userId: string;
  ownerId: string;
  ownerName: string | null;
  publicKey: string;
  counter: number;
  isActive: number;
  simulatorPort: number | null;
  deletedAt: string | null;
  createdAt: string;
}

const cardColumns = `card_id AS cardId, user_id AS userId, owner_id AS ownerId,
  owner_name AS ownerName, public_key_hex AS publicKey, last_counter AS counter,
  is_active AS isActive, simulator_port AS simulatorPort, deleted_at AS deletedAt, created_at AS createdAt`;

const explorerTables = ["devices", "cards", "transactions", "users"] as const;

interface LabUser {
  id: string;
  name: string | null;
  createdAt: string;
}

export class UserAlreadyHasCard extends Error {
  constructor() { super("Người dùng đã có thẻ. Phải gỡ thẻ hiện tại trước khi cấp hoặc khôi phục thẻ khác."); }
}

export class Database {
  private readonly db: DatabaseSync;

  constructor(private readonly filename = process.env.DB_PATH ?? path.join(process.cwd(), "data", "smartcard.sqlite")) {
    mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS cards (
        card_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        public_key_hex TEXT NOT NULL,
        algorithm TEXT NOT NULL,
        last_counter INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY COLLATE NOCASE,
        name TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS user_credentials (
        user_id TEXT PRIMARY KEY COLLATE NOCASE REFERENCES users(id),
        password_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        total_quantity INTEGER NOT NULL,
        available_quantity INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        card_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        card_equipment_id TEXT,
        quantity INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        counter INTEGER NOT NULL,
        payload TEXT NOT NULL,
        signature TEXT NOT NULL,
        signature_valid INTEGER NOT NULL,
        source TEXT NOT NULL
      );
    `);
    this.migrateCardRegistry();
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO devices (id, name, total_quantity, available_quantity)
      VALUES (?, ?, ?, ?)
    `);
    insert.run("OSC-001", "Oscilloscope", 2, 2);
    insert.run("PSU-001", "Nguồn DC", 3, 3);
    insert.run("ARD-001", "Arduino Uno", 5, 5);
  }

  private migrateCardRegistry(): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const cards = this.db.prepare("PRAGMA table_info(cards)").all();
      if (!cards.some(({ name }) => name === "is_active")) {
        this.db.exec("ALTER TABLE cards ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))");
      }
      if (!cards.some(({ name }) => name === "owner_id")) {
        this.db.exec("ALTER TABLE cards ADD COLUMN owner_id TEXT; UPDATE cards SET owner_id = user_id");
      }
      if (!cards.some(({ name }) => name === "simulator_port")) this.db.exec("ALTER TABLE cards ADD COLUMN simulator_port INTEGER");
      if (!cards.some(({ name }) => name === "owner_name")) this.db.exec("ALTER TABLE cards ADD COLUMN owner_name TEXT");
      if (!cards.some(({ name }) => name === "deleted_at")) this.db.exec("ALTER TABLE cards ADD COLUMN deleted_at TEXT");
      if (!this.db.prepare("PRAGMA table_info(transactions)").all().some(({ name }) => name === "owner_id")) {
        this.db.exec("ALTER TABLE transactions ADD COLUMN owner_id TEXT");
      }
      this.db.exec(`
        INSERT OR IGNORE INTO users (id, name, created_at)
        SELECT owner_id, owner_name, created_at FROM cards WHERE owner_id IS NOT NULL
        ORDER BY deleted_at IS NOT NULL, owner_name IS NULL, created_at, card_id;

        CREATE INDEX IF NOT EXISTS cards_current_owner ON cards(owner_id COLLATE NOCASE) WHERE deleted_at IS NULL;
        CREATE TRIGGER IF NOT EXISTS cards_one_owner_insert BEFORE INSERT ON cards
        WHEN NEW.deleted_at IS NULL
        BEGIN
          SELECT RAISE(ABORT, 'CARD_OWNER_EXISTS') WHERE EXISTS (
            SELECT 1 FROM cards WHERE owner_id = NEW.owner_id COLLATE NOCASE AND deleted_at IS NULL
          );
          SELECT RAISE(ABORT, 'CARD_OWNER_MISSING') WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_id);
        END;
        CREATE TRIGGER IF NOT EXISTS cards_one_owner_update BEFORE UPDATE OF owner_id, deleted_at, is_active ON cards
        WHEN NEW.deleted_at IS NULL AND (OLD.deleted_at IS NOT NULL OR NEW.owner_id IS NOT OLD.owner_id OR (NEW.is_active = 1 AND OLD.is_active = 0))
        BEGIN
          SELECT RAISE(ABORT, 'CARD_OWNER_EXISTS') WHERE EXISTS (
            SELECT 1 FROM cards WHERE owner_id = NEW.owner_id COLLATE NOCASE AND deleted_at IS NULL AND card_id <> OLD.card_id
          );
          SELECT RAISE(ABORT, 'CARD_OWNER_MISSING') WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.owner_id);
        END;
      `);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  devices(): Device[] {
    return this.db.prepare(`
      SELECT id, name, total_quantity AS totalQuantity,
             available_quantity AS availableQuantity
      FROM devices ORDER BY id
    `).all() as unknown as Device[];
  }

  device(id: string): Device | undefined {
    return this.db.prepare(`
      SELECT id, name, total_quantity AS totalQuantity,
             available_quantity AS availableQuantity
      FROM devices WHERE id = ?
    `).get(id) as unknown as Device | undefined;
  }

  createUser(id: string, name: string, passwordHash?: string): boolean {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const created = this.db.prepare("INSERT INTO users (id, name) VALUES (?, ?) ON CONFLICT(id) DO NOTHING").run(id, name).changes === 1;
      if (created && passwordHash) this.setUserPassword(id, passwordHash);
      this.db.exec("COMMIT");
      return created;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  setUserPassword(id: string, passwordHash: string): void {
    this.db.prepare("INSERT INTO user_credentials (user_id, password_hash) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET password_hash = excluded.password_hash").run(id, passwordHash);
  }

  userPassword(id: string): string | undefined {
    return this.db.prepare("SELECT password_hash FROM user_credentials WHERE user_id = ?").get(id)?.password_hash as string | undefined;
  }

  cardForOwner(id: string) {
    return this.db.prepare(`SELECT card_id AS cardId, is_active AS isActive, simulator_port AS simulatorPort
      FROM cards WHERE owner_id = ? COLLATE NOCASE AND deleted_at IS NULL ORDER BY created_at, card_id LIMIT 1`).get(id) ?? null;
  }

  user(id: string): LabUser | undefined {
    return this.db.prepare("SELECT id, name, created_at AS createdAt FROM users WHERE id = ?").get(id) as unknown as LabUser | undefined;
  }

  users() {
    return this.db.prepare(`
      SELECT users.id, users.name, users.created_at AS createdAt,
        (SELECT COUNT(*) FROM cards WHERE cards.owner_id = users.id COLLATE NOCASE AND deleted_at IS NULL) AS cardCount,
        EXISTS(SELECT 1 FROM user_credentials WHERE user_id = users.id) AS hasPassword
      FROM users ORDER BY cardCount, users.created_at DESC, users.id
    `).all();
  }

  hasCurrentCard(ownerId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM cards WHERE owner_id = ? COLLATE NOCASE AND deleted_at IS NULL").get(ownerId));
  }

  hasOtherCurrentCard(ownerId: string, cardId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM cards WHERE owner_id = ? COLLATE NOCASE AND card_id <> ? AND deleted_at IS NULL").get(ownerId, cardId));
  }

  private changeAssignment(run: () => void): void {
    try { run(); }
    catch (error) {
      if (error instanceof Error && error.message === "CARD_OWNER_EXISTS") throw new UserAlreadyHasCard();
      throw error;
    }
  }

  registerCard(cardId: string, userId: string, publicKeyHex: string, counter: number, ownerId: string, simulatorPort?: number): void {
    const owner = this.user(ownerId);
    if (!owner) throw new Error("Không tìm thấy người dùng đã đăng ký");
    this.changeAssignment(() => {
      this.db.prepare(`
        INSERT INTO cards (card_id, user_id, public_key_hex, algorithm, last_counter, owner_id, owner_name, is_active, simulator_port)
        VALUES (?, ?, ?, 'ECDSA-P256-SHA256', ?, ?, ?, 0, ?)
      `).run(cardId, userId, publicKeyHex, counter, owner.id, owner.name, simulatorPort ?? null);
    });
  }

  cardRegistration(cardId: string): RegisteredCard | undefined {
    return this.db.prepare(`SELECT ${cardColumns} FROM cards WHERE card_id = ?`).get(cardId) as unknown as RegisteredCard | undefined;
  }

  cardByKey(key: string): RegisteredCard | undefined {
    return this.db.prepare(`SELECT ${cardColumns} FROM cards WHERE public_key_hex = ? COLLATE NOCASE`).get(key) as unknown as RegisteredCard | undefined;
  }

  cards() {
    return (this.db.prepare(`SELECT ${cardColumns} FROM cards ORDER BY deleted_at IS NOT NULL, created_at DESC, card_id`)
      .all() as unknown as RegisteredCard[]).map(({ publicKey: _publicKey, ...card }) => card);
  }

  setCardActive(cardId: string, isActive: boolean): void {
    this.changeAssignment(() => {
      this.db.prepare("UPDATE cards SET is_active = ? WHERE card_id = ? AND deleted_at IS NULL").run(Number(isActive), cardId);
    });
  }

  hasOutstandingLoans(cardId: string): boolean {
    return Boolean(this.db.prepare(`
      SELECT 1 FROM transactions WHERE card_id = ? GROUP BY device_id
      HAVING SUM(CASE action WHEN 'BORROW' THEN quantity WHEN 'RETURN' THEN -quantity ELSE 0 END) > 0
      LIMIT 1
    `).get(cardId));
  }

  removeCard(cardId: string): void {
    this.db.prepare("UPDATE cards SET is_active = 0, deleted_at = CURRENT_TIMESTAMP WHERE card_id = ? AND deleted_at IS NULL").run(cardId);
  }

  restoreCard(cardId: string): void {
    this.changeAssignment(() => {
      this.db.prepare("UPDATE cards SET is_active = 0, deleted_at = NULL WHERE card_id = ? AND deleted_at IS NOT NULL").run(cardId);
    });
  }

  recordTransaction(transaction: Transaction): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const delta = transaction.action === "BORROW" ? -transaction.quantity : transaction.quantity;
      const device = this.db.prepare(
        "UPDATE devices SET available_quantity = available_quantity + ? WHERE id = ? AND available_quantity + ? BETWEEN 0 AND total_quantity",
      ).run(delta, transaction.deviceId, delta);
      if (device.changes !== 1) throw new Error("Tồn kho không khớp");
      const counter = this.db.prepare(
        "UPDATE cards SET last_counter = ? WHERE card_id = ? AND last_counter = ? AND is_active = 1 AND deleted_at IS NULL",
      ).run(transaction.counter, transaction.cardId, transaction.counter - 1);
      if (counter.changes !== 1) throw new Error("Counter đã thay đổi");
      this.saveTransaction(transaction);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  sqliteOverview(includeUsers = false) {
    return { filename: path.basename(this.filename), tables: explorerTables.filter((name) => includeUsers || name !== "users").map((name) => ({
      name,
      count: this.db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get()!.count,
    })) };
  }

  sqliteRows(table: string, search: string, page: number) {
    const name = explorerTables.find((candidate) => candidate === table);
    if (!name) return undefined;
    const columns = this.db.prepare(`PRAGMA table_info(${name})`).all().map((column) => ({
      name: String(column.name), type: String(column.type), primaryKey: Boolean(column.pk),
    }));
    const quoted = columns.map((column) => '"' + column.name.replaceAll('"', '""') + '"');
    const where = search ? " WHERE " + quoted.map((column) => `instr(lower(CAST(${column} AS TEXT)), lower(?)) > 0`).join(" OR ") : "";
    const params = search ? columns.map(() => search) : [];
    const count = Number(this.db.prepare(`SELECT COUNT(*) AS count FROM ${name}${where}`).get(...params)!.count);
    const pageSize = 25;
    const currentPage = Math.min(page, Math.max(1, Math.ceil(count / pageSize)));
    const order = name === "transactions" ? "timestamp DESC, id DESC" : (name === "cards" ? "card_id" : "id");
    const rows = this.db.prepare(`SELECT * FROM ${name}${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (currentPage - 1) * pageSize);
    return { name, columns, rows, count, page: currentPage, pageSize };
  }

  private saveTransaction(transaction: Transaction): void {
    this.db.prepare(`
      INSERT INTO transactions
        (id, action, card_id, user_id, device_id, card_equipment_id, quantity,
         timestamp, counter, payload, signature, signature_valid, source, owner_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      transaction.id, transaction.action, transaction.cardId, transaction.userId,
      transaction.deviceId, transaction.cardEquipmentId ?? null, transaction.quantity,
      transaction.timestamp, transaction.counter, transaction.payload ?? "",
      transaction.signature ?? "", transaction.signatureValid ? 1 : 0, transaction.source, transaction.ownerId ?? null,
    );
  }

  transactions(limit = -1, ownerId?: string): Transaction[] {
    const where = ownerId === undefined ? "" : `WHERE owner_id = ? COLLATE NOCASE OR (owner_id IS NULL AND EXISTS (
      SELECT 1 FROM cards WHERE cards.card_id = transactions.card_id AND cards.owner_id = ? COLLATE NOCASE
    ))`;
    return this.db.prepare(`
      SELECT id, action, card_id AS cardId, user_id AS userId,
        device_id AS deviceId, card_equipment_id AS cardEquipmentId,
        quantity, timestamp, counter, payload, signature,
        signature_valid AS signatureValid, source, owner_id AS ownerId
      FROM transactions ${where} ORDER BY timestamp DESC, id DESC LIMIT ?
    `).all(...(ownerId === undefined ? [] : [ownerId, ownerId]), limit) as unknown as Transaction[];
  }
}
