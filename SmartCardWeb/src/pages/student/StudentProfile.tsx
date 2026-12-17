import { FormEvent, useEffect, useState } from "react";
import { put } from "../../api/client";
import { CardProfile } from "../../api/types";
import { Feedback, PageHeading } from "../../components/Feedback";
import { useAction } from "../../components/useLoad";
import { formatBirthDate } from "../../validation";
import { useStudentMe } from "./StudentOverview";

const EMPTY: CardProfile = { name: "", dateOfBirth: "", address: "", insuranceNumber: "" };
const bytes = (value: string) => new TextEncoder().encode(value.trim()).length;
/** Same byte limits as the encrypted record on the card. */
const LIMITS: [keyof CardProfile, string, number][] = [["name", "Họ tên", 32], ["address", "Địa chỉ", 48], ["insuranceNumber", "Mã BHYT", 16]];

export function StudentProfile() {
  const me = useStudentMe();
  const [form, setForm] = useState<CardProfile>(EMPTY);
  const [editing, setEditing] = useState(false);
  const { busy, message, run } = useAction({ inline: true });

  useEffect(() => {
    if (me.data) setForm(me.data.profile);
  }, [me.data]);

  const tooLong = LIMITS.find(([field, , max]) => bytes(form[field]) > max);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (tooLong) return;
    const ok = await run(() => put("/student/profile", form), "Đã ghi hồ sơ lên thẻ.");
    if (ok) {
      setEditing(false);
      await me.reload();
    }
  }

  const profile = me.data?.profile;
  return (
    <>
      <PageHeading eyebrow="HỒ SƠ" title="Hồ sơ trên thẻ" />
      <p className="hint">Hồ sơ được mã hóa và lưu ngay trên thẻ bằng khóa sinh ra từ PIN của bạn; máy chủ không lưu bản sao.</p>
      {me.error && <p className="feedback error">{me.error}</p>}
      {profile && !editing && (
        <section className="panel narrow">
          <dl className="details">
            <dt>Họ tên</dt><dd>{profile.name || "—"}</dd>
            <dt>Ngày sinh</dt><dd>{formatBirthDate(profile.dateOfBirth)}</dd>
            <dt>Địa chỉ</dt><dd>{profile.address || "—"}</dd>
            <dt>Mã BHYT</dt><dd>{profile.insuranceNumber || "—"}</dd>
          </dl>
          <button className="button primary" onClick={() => setEditing(true)}>Sửa hồ sơ</button>
          <Feedback message={message} />
        </section>
      )}
      {editing && (
        <form className="panel narrow" onSubmit={submit}>
          <label>Họ tên<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Ngày sinh<input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></label>
          <label>Địa chỉ<input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
          <label>Mã BHYT<input value={form.insuranceNumber} onChange={(e) => setForm({ ...form, insuranceNumber: e.target.value })} /></label>
          {tooLong && <p className="feedback error">{tooLong[1]} quá dài: tối đa {tooLong[2]} byte (chữ có dấu tính 2–3 byte).</p>}
          <div className="button-row">
            <button className="button primary" disabled={busy || !!tooLong}>Ghi lên thẻ</button>
            <button type="button" className="button" onClick={() => { setEditing(false); if (profile) setForm(profile); }}>Hủy</button>
          </div>
          <Feedback message={message} />
        </form>
      )}
    </>
  );
}
