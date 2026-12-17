/** Same rules as the backend and the MySQL CHECK constraint. */
export const STUDENT_CODE = /^(CT|DT|AT)[0-9]{6}$/;
export const PIN = /^[0-9]{6}$/;
export const DEVICE_CODE = /^[A-Z0-9]{4}$/;

export function studentCodeError(code: string): string | null {
  if (!code) return "Nhập mã sinh viên.";
  return STUDENT_CODE.test(code) ? null : "Mã sinh viên gồm CT, DT hoặc AT và 6 chữ số, ví dụ CT050123.";
}

/** A student code (CT/DT/AT + 6 digits, any case) signs in with the card; anything else is an admin name. */
export function studentCodeOf(identifier: string): string | null {
  const code = identifier.trim().toUpperCase();
  return STUDENT_CODE.test(code) ? code : null;
}

/** CT/DT/AT followed by a digit or space but not a valid code: almost surely a mistyped student code. */
export function looksLikeMistypedCode(identifier: string): boolean {
  return /^(CT|DT|AT)[\s0-9]/i.test(identifier.trim()) && !studentCodeOf(identifier);
}

export function pinError(pin: string): string | null {
  return PIN.test(pin) ? null : "PIN gồm đúng 6 chữ số.";
}

/** Same rule as the backend: not one digit repeated, not a straight run like 123456 or 987654. */
export function isWeakPin(pin: string): boolean {
  const steps = new Set([...pin].slice(1).map((digit, i) => (Number(digit) - Number(pin[i]) + 10) % 10));
  return steps.size === 1 && [0, 1, 9].includes([...steps][0]);
}

export function newPinError(current: string, next: string, confirm: string): string | null {
  return pinError(next)
    ?? (next === current ? "PIN mới phải khác PIN hiện tại." : null)
    ?? (isWeakPin(next) ? "PIN quá dễ đoán (lặp một chữ số hoặc dãy liên tiếp)." : null)
    ?? (next !== confirm ? "Hai lần nhập PIN mới không khớp." : null);
}

export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
}

/** YYYY-MM-DD (stored on the card) → dd/mm/yyyy for display. */
export function formatBirthDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value || "—";
}
