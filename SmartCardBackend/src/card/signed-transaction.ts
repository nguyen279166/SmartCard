import { createPublicKey, verify } from "node:crypto";
import { AppError } from "../errors";

/** Card response to BORROW/RETURN, hex encoded. */
export interface SignedCardResult {
  payload: string;
  signature: string;
  counter: number;
}

export interface SignedPayload {
  studentCode: string;
  action: "BORROW" | "RETURN";
  equipmentCode: string;
  quantity: number;
  counter: number;
}

// DER prefix of a P-256 SubjectPublicKeyInfo; the 65-byte uncompressed point follows it.
const SPKI_P256_PREFIX = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

/** Payload layout: studentId(8) action(1) equipmentId(4) quantity(1) counter(2). */
export function parsePayload(payloadHex: string): SignedPayload {
  const payload = Buffer.from(payloadHex, "hex");
  if (payload.length !== 16 || !/^[0-9a-f]{32}$/i.test(payloadHex)) {
    throw new AppError(502, "PAYLOAD_MISMATCH", "Thẻ trả dữ liệu giao dịch không hợp lệ");
  }
  const action = payload[8] === 1 ? "BORROW" : payload[8] === 2 ? "RETURN" : undefined;
  if (!action) throw new AppError(502, "PAYLOAD_MISMATCH", "Thẻ trả dữ liệu giao dịch không hợp lệ");
  return {
    studentCode: payload.subarray(0, 8).toString("ascii"),
    action,
    equipmentCode: payload.subarray(9, 13).toString("ascii"),
    quantity: payload[13],
    counter: payload.readUInt16BE(14),
  };
}

/** ECDSA P-256 / SHA-256 over the payload with the card's registered public key (DER signature). */
export function signatureValid(publicKeyHex: string, payloadHex: string, signatureHex: string): boolean {
  try {
    const point = Buffer.from(publicKeyHex, "hex");
    if (point.length !== 65 || point[0] !== 0x04) return false;
    const key = createPublicKey({ key: Buffer.concat([SPKI_P256_PREFIX, point]), format: "der", type: "spki" });
    return verify("sha256", Buffer.from(payloadHex, "hex"), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

/**
 * Accepts the card's result only if it is signed by this card and describes exactly the requested
 * operation with a counter beyond the last one recorded (replays fail).
 */
export function checkSignedResult(
  expected: { publicKey: string; studentCode: string; action: "BORROW" | "RETURN"; equipmentCode: string; lastCounter: number },
  result: SignedCardResult,
): SignedPayload {
  if (typeof result?.signature !== "string" || !/^[0-9a-fA-F]{16,160}$/.test(result.signature)
      || typeof result.payload !== "string" || !signatureValid(expected.publicKey, result.payload, result.signature)) {
    throw new AppError(502, "BAD_SIGNATURE", "Chữ ký giao dịch của thẻ không hợp lệ");
  }
  const payload = parsePayload(result.payload);
  if (payload.studentCode !== expected.studentCode || payload.action !== expected.action
      || payload.equipmentCode !== expected.equipmentCode || payload.quantity !== 1) {
    throw new AppError(502, "PAYLOAD_MISMATCH", "Giao dịch trên thẻ không khớp yêu cầu");
  }
  if (payload.counter <= expected.lastCounter) {
    throw new AppError(409, "STALE_COUNTER", "Bộ đếm giao dịch của thẻ không tăng; giao dịch bị từ chối");
  }
  return payload;
}
