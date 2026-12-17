import { AppError } from "../errors";
import { CardGateway, CardProfile, CardSignedResult, CardStatus } from "./card-gateway";

/** Card-service error code → what the API answers. Unknown codes become a generic card failure. */
const ERRORS: Record<string, [number, string]> = {
  PIN_INVALID: [401, "PIN không đúng."],
  PIN_BLOCKED: [423, "Thẻ đã bị khóa do nhập sai PIN quá số lần. Hãy liên hệ quản trị viên để mở khóa."],
  PIN_CHANGE_REQUIRED: [403, "Bạn cần đổi PIN mặc định trước khi dùng thẻ."],
  NOT_AUTHORIZED: [401, "Thẻ từ chối thao tác; hãy đăng nhập lại."],
  INVALID_PIN_FORMAT: [400, "PIN mới phải gồm 6 chữ số và khác PIN hiện tại."],
  CARD_NOT_FOUND: [404, "Không tìm thấy thẻ trên trình mô phỏng."],
  CARD_EXISTS: [409, "Thẻ của sinh viên này đã có trên trình mô phỏng."],
  NOT_HOLDING: [409, "Thẻ không ghi nhận bạn đang mượn thiết bị này."],
  ALREADY_HOLDING: [409, "Bạn đang mượn thiết bị này rồi."],
  HOLDING_FULL: [409, "Thẻ đã ghi đủ số thiết bị đang mượn; hãy trả bớt trước."],
  ADMIN_KEY_REJECTED: [403, "Thẻ từ chối khóa quản trị. Kiểm tra CARD_MASTER_KEY."],
  COUNTER_EXHAUSTED: [409, "Bộ đếm giao dịch của thẻ đã hết; cần cấp thẻ mới."],
  SIMULATOR_DOWN: [503, "Trình mô phỏng thẻ chưa chạy. Hãy chạy ./project up."],
  BUSY: [503, "Thẻ đang bận, vui lòng thử lại."],
  OUTCOME_UNKNOWN: [504, "Thẻ không trả lời kịp; thao tác có thể đã xảy ra. Hãy tải lại trước khi thử lại."],
  INVALID_INPUT: [400, "Dữ liệu gửi tới thẻ không hợp lệ."],
};

export class CardServiceClient implements CardGateway {
  // A little above the card service's own 10 s APDU timeout, so it can answer OUTCOME_UNKNOWN first.
  constructor(private readonly baseUrl: string, private readonly token: string, private readonly timeoutMs = 12_000) {}

  install(studentCode: string, defaultPin: string, adminKeyHex: string) {
    return this.call<{ aid: string; publicKey: string }>("POST", "/cards",
      { studentId: studentCode, defaultPin, adminKey: adminKeyHex });
  }

  async remove(studentCode: string) {
    await this.call("DELETE", this.card(studentCode));
  }

  verify(studentCode: string, pin: string) {
    return this.call<CardStatus>("POST", this.card(studentCode, "verify"), { pin });
  }

  async changePin(studentCode: string, pin: string, newPin: string) {
    await this.call("POST", this.card(studentCode, "change-pin"), { pin, newPin });
  }

  async unblock(studentCode: string, adminKeyHex: string, newPin: string) {
    await this.call("POST", this.card(studentCode, "unblock"), { adminKey: adminKeyHex, newPin });
  }

  profile(studentCode: string, pin: string) {
    return this.call<CardProfile>("POST", this.card(studentCode, "profile"), { pin });
  }

  async updateProfile(studentCode: string, pin: string, profile: CardProfile) {
    await this.call("PUT", this.card(studentCode, "profile"), { pin, ...profile });
  }

  borrow(studentCode: string, pin: string, equipment: string) {
    return this.call<CardSignedResult>("POST", this.card(studentCode, "borrow"), { pin, equipment });
  }

  giveBack(studentCode: string, pin: string, equipment: string) {
    return this.call<CardSignedResult>("POST", this.card(studentCode, "return"), { pin, equipment });
  }

  async healthy(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(3_000) });
      return response.ok && (await response.json()).simulator === "up";
    } catch {
      return false;
    }
  }

  private card(studentCode: string, action?: string): string {
    return `/cards/${encodeURIComponent(studentCode)}${action ? `/${action}` : ""}`;
  }

  private async call<T>(method: string, path: string, form?: Record<string, string>): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { "X-Service-Token": this.token, "Content-Type": "application/x-www-form-urlencoded" },
        body: form ? new URLSearchParams(form).toString() : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      if ((error as Error).name === "TimeoutError") {
        throw new AppError(504, "OUTCOME_UNKNOWN", ERRORS.OUTCOME_UNKNOWN[1]);
      }
      throw new AppError(503, "CARD_SERVICE_DOWN", "Không kết nối được dịch vụ thẻ.");
    }
    const body = await response.json().catch(() => ({}));
    if (response.ok) return body as T;
    const code = typeof body.code === "string" ? body.code : "CARD_ERROR";
    const [status, message] = ERRORS[code] ?? [502, "Thao tác trên thẻ thất bại."];
    throw new AppError(status, code, message);
  }
}
