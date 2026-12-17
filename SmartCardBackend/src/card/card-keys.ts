import { createHmac, randomBytes, randomInt } from "node:crypto";

/** Per-card admin key, so one leaked card key cannot unblock any other card. */
export function cardAdminKey(masterKey: Buffer, studentCode: string): string {
  return createHmac("sha256", masterKey).update(studentCode, "ascii").digest().subarray(0, 16).toString("hex");
}

/** Six random digits from the CSPRNG; shown to the admin once and never stored. */
export function newDefaultPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function newCardId(): string {
  return `CARD-${randomBytes(6).toString("hex").toUpperCase()}`;
}
