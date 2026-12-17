import { FormEvent, useState } from "react";
import { get, patch, post, query } from "../../api/client";
import { Card, MailNotice, Page, Student } from "../../api/types";
import { Feedback, PageHeading, Pager, StatusPill } from "../../components/Feedback";
import { OneTimeSecretDialog } from "../../components/OneTimeSecretDialog";
import { useUi } from "../../components/ui/ui-provider";
import { useAction, useLoad } from "../../components/useLoad";
import { studentCodeError } from "../../validation";

export function AdminStudents() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const students = useLoad(() => get<Page<Student>>(`/admin/students${query({ search, page })}`), `${search}|${page}`);
  const cards = useLoad(() => get<Card[]>("/admin/cards"));
  const action = useAction();
  const ui = useUi();
  const [issued, setIssued] = useState<{ code: string; pin: string; mail: MailNotice } | null>(null);
  const liveCard = (code: string) => cards.data?.find((card) => card.studentCode === code && card.status !== "REMOVED");

  async function issueCard(code: string) {
    const result = await action.run(() => post<{ card: Card; defaultPin: string; mail: MailNotice }>(`/admin/students/${code}/card`),
      `Đã cấp thẻ cho ${code}. Thẻ dùng được ngay.`);
    if (result) setIssued({ code, pin: result.defaultPin, mail: result.mail });
    await cards.reload();
  }

  async function rename(student: Student) {
    const fullName = await ui.prompt({
      title: `Đổi họ tên ${student.code}`,
      label: "Họ tên",
      defaultValue: student.fullName,
      validate: (value) => (value.trim() ? (value.trim().length > 100 ? "Họ tên tối đa 100 ký tự." : null) : "Họ tên không được để trống."),
    });
    if (fullName === null) return;
    await action.run(() => patch(`/admin/students/${student.code}`, { fullName: fullName.trim() }), "Đã cập nhật họ tên.");
    await students.reload();
  }

  return (
    <>
      <PageHeading eyebrow="QUẢN TRỊ" title="Sinh viên" />
      <AddStudent onAdded={() => void students.reload()} />
      <section className="panel">
        <div className="data-toolbar">
          <label className="search-label">Tìm theo mã hoặc họ tên
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </label>
        </div>
        <Feedback message={action.message} />
        {students.error && <p className="feedback error">{students.error}</p>}
        <div className="table-wrap">
          <table>
            <thead><tr><th>Mã SV</th><th>Họ tên</th><th>Thẻ</th><th>Thao tác</th></tr></thead>
            <tbody>
              {students.data?.items.map((student) => {
                const card = liveCard(student.code);
                return (
                  <tr key={student.code}>
                    <td className="mono">{student.code}</td>
                    <td>{student.fullName}</td>
                    <td>{card
                      ? <StatusPill ok={card.status === "ACTIVE"}>{card.status === "ACTIVE" ? "Đang hoạt động" : "Đã vô hiệu hóa"}</StatusPill>
                      : <span className="pill">Chưa có thẻ</span>}</td>
                    <td className="button-row">
                      <button className="button" onClick={() => void rename(student)}>Sửa họ tên</button>
                      {!card && <button className="button primary" disabled={action.busy} onClick={() => void issueCard(student.code)}>Cấp thẻ</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {students.data && students.data.items.length === 0 && <p className="empty">Chưa có sinh viên nào.</p>}
        {students.data && <Pager page={students.data.page} total={students.data.total} pageSize={students.data.pageSize} onPage={setPage} />}
      </section>
      <OneTimeSecretDialog
        title={`PIN mặc định của ${issued?.code ?? ""}`}
        secret={issued?.pin ?? null}
        mail={issued?.mail}
        note="Đưa PIN này cho sinh viên. Lần đăng nhập đầu tiên sinh viên phải đổi PIN."
        onClose={() => setIssued(null)}
      />
    </>
  );
}

function AddStudent({ onAdded }: { onAdded(): void }) {
  const [code, setCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [touched, setTouched] = useState(false);
  const { busy, message, run } = useAction();
  const problem = studentCodeError(code);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (problem || !fullName.trim()) return;
    const ok = await run(() => post("/admin/students", { code, fullName }), `Đã thêm ${code}.`);
    if (ok) {
      setCode(""); setFullName(""); setTouched(false);
      onAdded();
    }
  }

  return (
    <form className="panel add-form" onSubmit={submit} noValidate aria-label="Thêm sinh viên">
      <h2>Thêm sinh viên</h2>
      <div className="field-grid">
        <label>Mã sinh viên
          <input value={code} placeholder="CT050123" aria-invalid={touched && !!problem} onChange={(e) => setCode(e.target.value.toUpperCase().trim())} />
        </label>
        <label>Họ tên
          <input value={fullName} maxLength={100} aria-invalid={touched && !fullName.trim()} onChange={(e) => setFullName(e.target.value)} />
        </label>
      </div>
      {touched && problem && <p className="feedback error">{problem}</p>}
      {touched && !fullName.trim() && <p className="feedback error">Nhập họ tên.</p>}
      <button className="button primary" disabled={busy}>Thêm</button>
      <Feedback message={message} />
    </form>
  );
}
