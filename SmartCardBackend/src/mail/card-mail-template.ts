import { DueCardMail } from "./card-mail-outbox";

const dateFormat = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });

/** Plain-text mail with the card details and the default PIN the student must change at first login. */
export function cardMail(mail: DueCardMail, publicUrl: string): { subject: string; text: string } {
  const issued = mail.kind === "ISSUED";
  const subject = issued ? "Thẻ phòng thí nghiệm của bạn đã được cấp" : "PIN thẻ phòng thí nghiệm của bạn đã được cấp lại";
  const text = [
    `Chào ${mail.studentName},`,
    "",
    issued
      ? "Thẻ phòng thí nghiệm của bạn đã được cấp và dùng được ngay."
      : "Quản trị viên đã mở khóa thẻ của bạn và cấp một PIN mặc định mới.",
    "",
    `  Mã sinh viên:  ${mail.studentCode}`,
    `  Mã thẻ:        ${mail.cardId}`,
    `  Ngày cấp thẻ:  ${dateFormat.format(mail.cardCreatedAt)}`,
    `  PIN mặc định:  ${mail.pin}`,
    "",
    `Đăng nhập tại ${publicUrl} bằng mã sinh viên và PIN trên. Lần đầu đăng nhập bạn phải đổi sang PIN`,
    "của riêng mình (6 chữ số) trước khi mượn thiết bị.",
    "",
    "Không chia sẻ PIN cho ai. Nhập sai PIN 2 lần liên tiếp sẽ dừng đăng nhập cho tới khi quản trị viên",
    "mở khóa thẻ.",
    "",
    "Thư này được gửi tự động, vui lòng không trả lời.",
  ].join("\n");
  return { subject, text };
}
