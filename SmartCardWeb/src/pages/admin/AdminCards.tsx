import { useState } from "react";
import { del, get, patch, post } from "../../api/client";
import { Card, CardMail, MailNotice } from "../../api/types";
import { Feedback, PageHeading, StatusPill } from "../../components/Feedback";
import { OneTimeSecretDialog } from "../../components/OneTimeSecretDialog";
import { useUi } from "../../components/ui/ui-provider";
import { useAction, useLoad } from "../../components/useLoad";
import { formatDateTime } from "../../validation";

function MailState({ mail }: { mail: CardMail | null | undefined }) {
  if (!mail) return <span className="pill">Không gửi</span>;
  if (mail.status === "SENT") return <span className="pill good" title={mail.email}>Đã gửi</span>;
  if (mail.status === "PENDING") return <span className="pill" title={mail.email}>Đang gửi</span>;
  return (
    <>
      <span className="pill bad" title={mail.email}>Chưa gửi được</span>
      <small className="block mail-error" title={mail.error ?? ""}>{mail.error}</small>
    </>
  );
}

const STATUS_LABEL: Record<Card["status"], string> = { ACTIVE: "Đang hoạt động", DISABLED: "Đã vô hiệu hóa", REMOVED: "Đã gỡ" };

export function AdminCards() {
  const cards = useLoad(() => get<Card[]>("/admin/cards"));
  const action = useAction();
  const ui = useUi();
  const [showRemoved, setShowRemoved] = useState(false);
  const [newPin, setNewPin] = useState<{ code: string; pin: string; mail: MailNotice } | null>(null);

  async function change(card: Card, work: () => Promise<unknown>, success: string) {
    await action.run(work, success);
    await cards.reload();
  }

  async function disable(card: Card) {
    const ok = await ui.confirm({
      title: `Vô hiệu hóa thẻ ${card.studentCode}?`,
      description: "Sinh viên sẽ không đăng nhập, mượn hay trả thiết bị bằng thẻ này cho tới khi bạn bật lại.",
      confirmLabel: "Vô hiệu hóa",
      tone: "warning",
    });
    if (ok) await change(card, () => patch(`/admin/cards/${card.id}`, { status: "DISABLED" }), "Đã vô hiệu hóa thẻ.");
  }

  async function remove(card: Card) {
    const ok = await ui.confirm({
      title: `Gỡ thẻ của ${card.studentCode}?`,
      description: "Applet trên thẻ sẽ bị xóa và không khôi phục được. Muốn sinh viên dùng tiếp thì phải cấp thẻ mới.",
      confirmLabel: "Gỡ thẻ",
      tone: "danger",
    });
    if (ok) await change(card, () => del(`/admin/cards/${card.id}`), "Đã gỡ thẻ.");
  }

  async function unblock(card: Card) {
    const ok = await ui.confirm({
      title: `Mở khóa thẻ ${card.studentCode}?`,
      description: "Thẻ sẽ nhận một PIN mặc định mới, PIN cũ không dùng được nữa. Sinh viên phải đổi PIN ở lần đăng nhập tới.",
      confirmLabel: "Mở khóa thẻ",
      tone: "warning",
    });
    if (!ok) return;
    const result = await action.run(() => post<{ defaultPin: string; mail: MailNotice }>(`/admin/cards/${card.id}/unblock`), `Đã mở khóa thẻ ${card.studentCode}.`);
    if (result) setNewPin({ code: card.studentCode, pin: result.defaultPin, mail: result.mail });
    await cards.reload();
  }

  const visible = cards.data?.filter((card) => showRemoved || card.status !== "REMOVED") ?? [];

  return (
    <>
      <PageHeading eyebrow="QUẢN TRỊ" title="Thẻ">
        <label className="inline-check">
          <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Hiện cả thẻ đã gỡ
        </label>
      </PageHeading>
      <p className="hint">Cấp thẻ mới ở trang Sinh viên; thẻ dùng được ngay. Vô hiệu hóa khi sinh viên báo mất thẻ.</p>
      <Feedback message={action.message} />
      {cards.error && <p className="feedback error">{cards.error}</p>}
      <section className="panel table-wrap">
        <table>
          <thead><tr><th>Sinh viên</th><th>Mã thẻ</th><th>Trạng thái</th><th>Bộ đếm</th><th>Ngày cấp</th><th>Email</th><th>Thao tác</th></tr></thead>
          <tbody>
            {visible.map((card) => (
              <tr key={card.id}>
                <td><strong className="mono">{card.studentCode}</strong><small className="block">{card.studentName}</small></td>
                <td className="mono">{card.id}</td>
                <td><StatusPill ok={card.status === "ACTIVE"}>{STATUS_LABEL[card.status]}</StatusPill></td>
                <td>{card.counter}</td>
                <td>{formatDateTime(card.createdAt)}</td>
                <td><MailState mail={card.mail} /></td>
                <td className="button-row">
                  {card.status === "DISABLED" && <button className="button primary" disabled={action.busy}
                    onClick={() => void change(card, () => patch(`/admin/cards/${card.id}`, { status: "ACTIVE" }), "Đã bật lại thẻ.")}>Bật lại</button>}
                  {card.status === "ACTIVE" && <button className="button" disabled={action.busy}
                    onClick={() => void disable(card)}>Vô hiệu hóa</button>}
                  {card.status !== "REMOVED" && <button className="button" disabled={action.busy} onClick={() => void unblock(card)}>Mở khóa</button>}
                  {card.status !== "REMOVED" && <button className="button danger" disabled={action.busy}
                    onClick={() => void remove(card)}>Gỡ thẻ</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {cards.data && visible.length === 0 && <p className="empty">Chưa có thẻ nào.</p>}
      </section>
      <OneTimeSecretDialog
        title={`PIN mặc định mới của ${newPin?.code ?? ""}`}
        secret={newPin?.pin ?? null}
        mail={newPin?.mail}
        note="Thẻ đã được mở khóa. Đưa PIN này cho sinh viên; lần đăng nhập tới sinh viên phải đổi PIN."
        onClose={() => setNewPin(null)}
      />
    </>
  );
}
