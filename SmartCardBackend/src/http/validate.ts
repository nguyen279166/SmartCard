import { AppError } from "../errors";
import { CardProfile } from "../card/card-gateway";

export function pin(value: unknown, field = "PIN"): string {
  if (typeof value !== "string" || !/^[0-9]{6}$/.test(value)) {
    throw new AppError(400, "INVALID_PIN_FORMAT", `${field} phải gồm đúng 6 chữ số.`);
  }
  return value;
}

/** A new PIN: 6 digits, not one digit repeated and not a straight run like 123456 or 987654. */
export function newPin(value: unknown): string {
  const candidate = pin(value, "PIN mới");
  const steps = new Set([...candidate].slice(1).map((digit, i) => (Number(digit) - Number(candidate[i]) + 10) % 10));
  if (steps.size === 1 && [0, 1, 9].includes([...steps][0])) {
    throw new AppError(400, "WEAK_PIN", "PIN mới quá dễ đoán (lặp một chữ số hoặc dãy liên tiếp). Hãy chọn PIN khác.");
  }
  return candidate;
}

export function positiveId(value: unknown, what: string): number {
  const id = typeof value === "string" && /^[0-9]{1,10}$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(id) || (id as number) < 1 || (id as number) > 2 ** 31) {
    throw new AppError(400, "INVALID_ID", `${what} không hợp lệ.`);
  }
  return id as number;
}

/** Field byte sizes match the applet's encrypted profile record. */
const PROFILE_FIELDS: [keyof CardProfile, string, number][] = [
  ["name", "Họ tên", 32],
  ["dateOfBirth", "Ngày sinh", 10],
  ["address", "Địa chỉ", 48],
  ["insuranceNumber", "Số bảo hiểm", 16],
];

export function cardProfile(body: unknown): CardProfile {
  const input = (body ?? {}) as Record<string, unknown>;
  const profile = {} as CardProfile;
  for (const [field, label, maxBytes] of PROFILE_FIELDS) {
    const value = input[field] ?? "";
    if (typeof value !== "string" || Buffer.byteLength(value.trim(), "utf8") > maxBytes) {
      throw new AppError(400, "INVALID_PROFILE", `${label} tối đa ${maxBytes} byte (chữ có dấu tính 2–3 byte).`);
    }
    profile[field] = value.trim();
  }
  if (profile.dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(profile.dateOfBirth)) {
    throw new AppError(400, "INVALID_PROFILE", "Ngày sinh phải có dạng YYYY-MM-DD.");
  }
  return profile;
}
