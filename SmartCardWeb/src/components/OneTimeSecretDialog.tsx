import { useEffect, useRef, useState } from "react";
import { MailNotice } from "../api/types";

/**
 * Shows a default PIN exactly once. The PIN lives only in the caller's state; closing calls
 * onClose, which must clear it, so the dialog cannot be reopened with the same PIN.
 */
export function OneTimeSecretDialog({ title, secret, note, mail, onClose }: {
  title: string;
  secret: string | null;
  note: string;
  mail?: MailNotice | null;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (secret && !element.open) element.showModal?.() ?? element.setAttribute("open", "");
    if (!secret && element.open) element.close?.() ?? element.removeAttribute("open");
    setCopied(false);
  }, [secret]);

  if (!secret) return <dialog ref={dialog} aria-label={title} />;

  return (
    <dialog ref={dialog} aria-labelledby="secret-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="dialog-header">
        <h2 id="secret-title">{title}</h2>
      </div>
      <p className="hint">{note}</p>
      <p className="secret" aria-label="PIN mặc định">{secret}</p>
      {mail?.queued && <p className="feedback">PIN và thông tin thẻ đang được gửi tới <strong>{mail.email}</strong>.</p>}
      {mail && !mail.queued && <p className="feedback error" role="status">{mail.warning}</p>}
      <p className="feedback pending">PIN chỉ hiện một lần. Đóng hộp thoại là không xem lại được.</p>
      <div className="button-row">
        <button className="button" onClick={async () => {
          await navigator.clipboard?.writeText(secret).catch(() => undefined);
          setCopied(true);
        }}>{copied ? "Đã sao chép" : "Sao chép"}</button>
        <button className="button solid" onClick={onClose}>Tôi đã ghi lại, đóng</button>
      </div>
    </dialog>
  );
}
