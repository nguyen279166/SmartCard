import { FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { post } from "../api/client";
import { Me } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { HOME } from "../auth/RequireRole";
import { Feedback } from "../components/Feedback";
import { useAction } from "../components/useLoad";
import { pinError, studentCodeError } from "../validation";

export function LoginPage() {
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"STUDENT" | "ADMIN">("STUDENT");
  if (me) return <Navigate to={HOME[me.role]} replace />;

  function signedIn(next: Me) {
    setMe(next);
    navigate(HOME[next.role], { replace: true });
  }

  return (
    <main className="login-page">
      <section className="panel login-panel" aria-labelledby="login-title">
        <p className="eyebrow">LAB CARD</p>
        <h1 id="login-title">Đăng nhập</h1>
        <div className="tabs" role="tablist" aria-label="Loại tài khoản">
          <button role="tab" aria-selected={tab === "STUDENT"} className={tab === "STUDENT" ? "button primary" : "button"} onClick={() => setTab("STUDENT")}>Sinh viên</button>
          <button role="tab" aria-selected={tab === "ADMIN"} className={tab === "ADMIN" ? "button primary" : "button"} onClick={() => setTab("ADMIN")}>Quản trị viên</button>
        </div>
        {tab === "STUDENT" ? <StudentLogin onDone={signedIn} /> : <AdminLogin onDone={signedIn} />}
      </section>
    </main>
  );
}

function StudentLogin({ onDone }: { onDone(me: Me): void }) {
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [touched, setTouched] = useState(false);
  const { busy, message, run } = useAction();
  const codeProblem = studentCodeError(code);
  const pinProblem = pinError(pin);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (codeProblem || pinProblem) return;
    const me = await run(() => post<Me>("/student/login", { code, pin }));
    setPin("");
    if (me) onDone(me);
  }

  return (
    <form onSubmit={submit} noValidate>
      <label>Mã sinh viên
        <input value={code} autoComplete="username" placeholder="CT050123" aria-invalid={touched && !!codeProblem}
          onChange={(event) => setCode(event.target.value.toUpperCase().trim())} />
      </label>
      {touched && codeProblem && <p className="feedback error">{codeProblem}</p>}
      <label>PIN thẻ
        <input value={pin} type="password" inputMode="numeric" autoComplete="current-password" maxLength={6}
          aria-invalid={touched && !!pinProblem} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} />
      </label>
      {touched && pinProblem && <p className="feedback error">{pinProblem}</p>}
      <p className="hint">PIN là 6 chữ số của thẻ. Lần đầu dùng PIN mặc định quản trị viên đưa, rồi đổi sang PIN của bạn.</p>
      <button className="button primary" disabled={busy}>{busy ? "Đang kiểm tra thẻ…" : "Đăng nhập"}</button>
      <Feedback message={message} />
    </form>
  );
}

function AdminLogin({ onDone }: { onDone(me: Me): void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const { busy, message, run } = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const me = await run(() => post<Me>("/admin/login", { username, password }));
    setPassword("");
    if (me) onDone(me);
  }

  return (
    <form onSubmit={submit}>
      <label>Tên đăng nhập
        <input value={username} autoComplete="username" required onChange={(event) => setUsername(event.target.value)} />
      </label>
      <label>Mật khẩu
        <input value={password} type="password" autoComplete="current-password" required onChange={(event) => setPassword(event.target.value)} />
      </label>
      <button className="button primary" disabled={busy}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
      <Feedback message={message} />
    </form>
  );
}
