import { FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { post } from "../api/client";
import { Me } from "../api/types";
import { useAuth } from "../auth/AuthProvider";
import { HOME } from "../auth/RequireRole";
import { Feedback } from "../components/Feedback";
import { useAction } from "../components/useLoad";
import { looksLikeMistypedCode, pinError, studentCodeError, studentCodeOf } from "../validation";

export function LoginPage() {
  const { me, setMe } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<{ field: "identifier" | "secret"; text: string } | null>(null);
  const { busy, message, run } = useAction();
  if (me) return <Navigate to={HOME[me.role]} replace />;

  const studentCode = studentCodeOf(identifier);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const identifierIssue = !identifier.trim() ? "Nhập mã sinh viên hoặc tên đăng nhập."
      : looksLikeMistypedCode(identifier) ? studentCodeError(identifier.trim().toUpperCase()) : null;
    const secretIssue = !secret ? "Nhập PIN hoặc mật khẩu." : studentCode ? pinError(secret) : null;
    const issue = identifierIssue ? { field: "identifier" as const, text: identifierIssue }
      : secretIssue ? { field: "secret" as const, text: secretIssue } : null;
    setProblem(issue);
    if (issue) return;
    const signedIn = await run(() => studentCode
      ? post<Me>("/student/login", { code: studentCode, pin: secret })
      : post<Me>("/admin/login", { username: identifier.trim(), password: secret }));
    setSecret("");
    if (signedIn) {
      setMe(signedIn);
      navigate(HOME[signedIn.role], { replace: true });
    }
  }

  return (
    <main className="login-page">
      <section className="panel login-panel" aria-labelledby="login-title">
        <p className="eyebrow">LAB CARD</p>
        <h1 id="login-title">Đăng nhập</h1>
        <form onSubmit={submit} noValidate>
          <label>Mã sinh viên hoặc tên đăng nhập
            <input value={identifier} autoComplete="username" autoCapitalize="none" spellCheck={false}
              aria-invalid={problem?.field === "identifier"} aria-describedby={problem?.field === "identifier" ? "login-problem" : undefined}
              onChange={(event) => setIdentifier(event.target.value)} />
          </label>
          <label>PIN hoặc mật khẩu
            <input value={secret} type="password" autoComplete="current-password" inputMode={studentCode ? "numeric" : "text"}
              aria-invalid={problem?.field === "secret"} aria-describedby={problem?.field === "secret" ? "login-problem" : undefined}
              onChange={(event) => setSecret(event.target.value)} />
          </label>
          {problem && <p id="login-problem" className="feedback error" role="alert">{problem.text}</p>}
          <p className="hint">
            {studentCode
              ? "Sinh viên: nhập PIN 6 số của thẻ. Lần đầu dùng PIN mặc định quản trị viên đưa, rồi đổi sang PIN của bạn."
              : "Sinh viên đăng nhập bằng mã sinh viên và PIN thẻ; quản trị viên dùng tên đăng nhập và mật khẩu."}
          </p>
          <button className="button primary" disabled={busy}>
            {busy ? (studentCode ? "Đang kiểm tra thẻ…" : "Đang đăng nhập…") : "Đăng nhập"}
          </button>
          <Feedback message={message} />
        </form>
      </section>
    </main>
  );
}
