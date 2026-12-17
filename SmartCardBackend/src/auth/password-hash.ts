import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { AppError } from "../errors";

const derive = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
// Compared against when the username does not exist, so both paths cost one scrypt.
const DUMMY_HASH = `${"0".repeat(32)}:${"00".repeat(64)}`;
const MAX_PARALLEL = 4;
let running = 0;

async function key(password: string, salt: string): Promise<Buffer> {
  if (running >= MAX_PARALLEL) throw new AppError(429, "BUSY", "Hệ thống đang xử lý nhiều yêu cầu. Vui lòng thử lại.");
  running++;
  try {
    return await derive(password, salt, 64);
  } finally {
    running--;
  }
}

/** Admin password policy: 12 to 128 bytes. */
export function adminPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || Buffer.byteLength(value) > 128) {
    throw new AppError(400, "INVALID_PASSWORD", "Mật khẩu cần ít nhất 12 ký tự và không quá 128 byte.");
  }
  return value;
}

/** scrypt, stored as "saltHex:keyHex". */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await key(password, salt)).toString("hex")}`;
}

export async function passwordMatches(password: string, stored: string | undefined): Promise<boolean> {
  const [salt, expected] = (stored ?? DUMMY_HASH).split(":");
  const actual = await key(password, salt);
  const ok = timingSafeEqual(actual, Buffer.from(expected, "hex"));
  return ok && stored !== undefined;
}
