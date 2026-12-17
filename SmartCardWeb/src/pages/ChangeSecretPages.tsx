import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { post } from "../api/client";
import { useAuth } from "../auth/AuthProvider";
import { Feedback, PageHeading } from "../components/Feedback";
import { useAction } from "../components/useLoad";
import { newPinError } from "../validation";

/** Admin password change; the only admin page open until the seeded password is changed. */
export function AdminChangePassword() {
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, message, run } = useAction({ inline: true });
  const forced = me?.role === "ADMIN" && me.mustChangePassword;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = next.length < 12 ? "Mật khẩu mới cần ít nhất 12 ký tự." : next !== confirm ? "Hai lần nhập mật khẩu mới không khớp." : null;
    setProblem(issue);
    if (issue) return;
    const ok = await run(() => post("/admin/password", { currentPassword: current, newPassword: next }), "Đã đổi mật khẩu.");
    setCurrent(""); setNext(""); setConfirm("");
    if (ok && me?.role === "ADMIN") {
      setMe({ ...me, mustChangePassword: false });
      if (forced) navigate("/admin", { replace: true });
    }
  }

  return (
    <>
      <PageHeading eyebrow="TÀI KHOẢN" title="Đổi mật khẩu" />
      {forced && <p className="feedback pending" role="status">Đây là lần đăng nhập đầu tiên. Hãy đổi mật khẩu được cấp sẵn trước khi tiếp tục.</p>}
      <form className="panel narrow" onSubmit={submit}>
        <label>Mật khẩu hiện tại<input type="password" autoComplete="current-password" value={current} required onChange={(e) => setCurrent(e.target.value)} /></label>
        <label>Mật khẩu mới (ít nhất 12 ký tự)<input type="password" autoComplete="new-password" value={next} required onChange={(e) => setNext(e.target.value)} /></label>
        <label>Nhập lại mật khẩu mới<input type="password" autoComplete="new-password" value={confirm} required onChange={(e) => setConfirm(e.target.value)} /></label>
        {problem && <p className="feedback error">{problem}</p>}
        <button className="button primary" disabled={busy}>Đổi mật khẩu</button>
        <Feedback message={message} />
      </form>
    </>
  );
}

/** Student PIN change; the only student page open while the default PIN is in use. */
export function StudentChangePin() {
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, message, run } = useAction({ inline: true });
  const forced = me?.role === "STUDENT" && me.mustChangePin;
  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const issue = newPinError(current, next, confirm);
    setProblem(issue);
    if (issue) return;
    const ok = await run(() => post("/student/pin", { currentPin: current, newPin: next }), "Đã đổi PIN trên thẻ.");
    setCurrent(""); setNext(""); setConfirm("");
    if (ok && me?.role === "STUDENT") {
      setMe({ ...me, mustChangePin: false });
      if (forced) navigate("/student", { replace: true });
    }
  }

  return (
    <>
      <PageHeading eyebrow="THẺ" title="Đổi PIN" />
      {forced && <p className="feedback pending" role="status">Thẻ đang dùng PIN mặc định. Bạn cần đổi sang PIN của riêng mình trước khi dùng thẻ.</p>}
      <form className="panel narrow" onSubmit={submit} noValidate>
        <label>PIN hiện tại<input type="password" inputMode="numeric" value={current} onChange={(e) => setCurrent(digits(e.target.value))} /></label>
        <label>PIN mới (6 chữ số)<input type="password" inputMode="numeric" value={next} onChange={(e) => setNext(digits(e.target.value))} /></label>
        <label>Nhập lại PIN mới<input type="password" inputMode="numeric" value={confirm} onChange={(e) => setConfirm(digits(e.target.value))} /></label>
        {problem && <p className="feedback error">{problem}</p>}
        <p className="hint">Nhập sai PIN hai lần liên tiếp khi đăng nhập sẽ khóa đăng nhập để bảo vệ thẻ; khi đó cần quản trị viên cấp lại PIN.</p>
        <button className="button primary" disabled={busy}>Đổi PIN</button>
        <Feedback message={message} />
      </form>
    </>
  );
}
