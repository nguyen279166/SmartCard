import { randomUUID } from "node:crypto";
import { RowDataPacket } from "mysql2/promise";
import { checkSignedResult, SignedCardResult } from "../card/signed-transaction";
import { Db, inTransaction } from "../db/pool";
import { AppError } from "../errors";

export type CardAction = "BORROW" | "RETURN";

export interface LockedDevice {
  id: number;
  cardCode: string;
  name: string;
  total: number;
  available: number;
  archived: boolean;
}

export interface LockedCard {
  id: string;
  studentCode: string;
  publicKey: string;
  counter: number;
}

/** Performs the operation on the physical card and returns its signed result. */
export type CardCall = (context: { card: LockedCard; device: LockedDevice }) => Promise<SignedCardResult>;

export interface RecordedTransaction {
  id: string;
  action: CardAction;
  cardId: string;
  studentCode: string;
  deviceId: number;
  counter: number;
  signatureValid: true;
}

/**
 * Borrow or return one unit. The card row, then the device row, are locked FOR UPDATE for the whole
 * operation, so stock is checked, the card is called and the result is written as one unit: two
 * students racing for the last item cannot both get a signed borrow from their cards.
 * If the card succeeds but a later step fails (timeout, bad signature, commit error), card and
 * database disagree. That is detected, not repaired: GET /api/student/me compares the card's
 * holding and counter with the ledger and reports the difference for an admin to reconcile.
 */
export async function performCardTransaction(
  db: Db,
  request: { cardId: string; deviceId: number; action: CardAction },
  cardCall: CardCall,
): Promise<RecordedTransaction> {
  return inTransaction(db, async (connection) => {
    const [cards] = await connection.query<RowDataPacket[]>(
      "SELECT id, student_code, public_key, counter, status FROM cards WHERE id = ? FOR UPDATE", [request.cardId]);
    const cardRow = cards[0];
    if (!cardRow || cardRow.status !== "ACTIVE") {
      throw new AppError(403, "CARD_INACTIVE", "Thẻ đã bị vô hiệu hóa. Hãy liên hệ quản trị viên.");
    }
    const [devices] = await connection.query<RowDataPacket[]>(
      "SELECT id, card_code, name, total, available, archived_at FROM devices WHERE id = ? FOR UPDATE", [request.deviceId]);
    const deviceRow = devices[0];
    if (!deviceRow) throw new AppError(404, "DEVICE_NOT_FOUND", "Không tìm thấy thiết bị");
    const device: LockedDevice = {
      id: deviceRow.id, cardCode: deviceRow.card_code, name: deviceRow.name,
      total: deviceRow.total, available: deviceRow.available, archived: deviceRow.archived_at !== null,
    };
    if (request.action === "BORROW") {
      if (device.archived) throw new AppError(409, "DEVICE_ARCHIVED", "Thiết bị đã ngừng cho mượn");
      if (device.available < 1) throw new AppError(409, "OUT_OF_STOCK", "Thiết bị đã hết trong kho");
    } else if (device.available >= device.total) {
      throw new AppError(409, "STOCK_FULL", "Kho đã đủ số lượng thiết bị này; cần đối chiếu trước khi nhận trả");
    }

    const card: LockedCard = {
      id: cardRow.id, studentCode: cardRow.student_code, publicKey: cardRow.public_key, counter: cardRow.counter,
    };
    const result = await cardCall({ card, device });
    const payload = checkSignedResult({
      publicKey: card.publicKey, studentCode: card.studentCode, action: request.action,
      equipmentCode: device.cardCode, lastCounter: card.counter,
    }, result);

    const id = randomUUID();
    await connection.query("UPDATE devices SET available = available + ? WHERE id = ?",
      [request.action === "BORROW" ? -1 : 1, device.id]);
    await connection.query("UPDATE cards SET counter = ? WHERE id = ?", [payload.counter, card.id]);
    await connection.query(`INSERT INTO transactions
      (id, card_id, student_code, device_id, action, quantity, counter, payload, signature, signature_valid)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1)`,
    [id, card.id, card.studentCode, device.id, request.action, payload.counter, result.payload.toLowerCase(), result.signature.toLowerCase()]);
    return {
      id, action: request.action, cardId: card.id, studentCode: card.studentCode,
      deviceId: device.id, counter: payload.counter, signatureValid: true,
    };
  });
}
