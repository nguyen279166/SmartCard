import { UiProvider } from "../components/ui/ui-provider";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { AuthProvider } from "../auth/AuthProvider";

/** Records login calls; /auth/me says signed out until a login succeeds. */
function serve(loginReply: (path: string, body: Record<string, string>) => Response) {
  const logins: { path: string; body: Record<string, string> }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/auth/me")) return Response.json({ code: "UNAUTHENTICATED", message: "Hãy đăng nhập." }, { status: 401 });
    if (url.endsWith("/login")) {
      const path = new URL(url, "http://x").pathname;
      const body = JSON.parse(String(init?.body));
      logins.push({ path, body });
      return loginReply(path, body);
    }
    if (url.includes("/admin/stats")) return Response.json({ days: 14, daily: [], topDevices: [] });
    if (url.includes("/admin/overview")) {
      return Response.json({ students: 0, cards: { ACTIVE: 0, DISABLED: 0, REMOVED: 0 }, devicesOnLoan: 0, stockMismatches: [], lockedLogins: [], cardService: true });
    }
    return Response.json([]);
  });
  return logins;
}

async function signIn(identifier: string, secret: string) {
  render(<MemoryRouter initialEntries={["/login"]}><UiProvider><AuthProvider><App /></AuthProvider></UiProvider></MemoryRouter>);
  await userEvent.type(await screen.findByLabelText("Mã sinh viên hoặc tên đăng nhập"), identifier);
  await userEvent.type(screen.getByLabelText("PIN hoặc mật khẩu"), secret);
  await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
}

describe("single login form", () => {
  it("has no role switch", async () => {
    serve(() => Response.json({}));
    render(<MemoryRouter initialEntries={["/login"]}><UiProvider><AuthProvider><App /></AuthProvider></UiProvider></MemoryRouter>);
    await screen.findByLabelText("Mã sinh viên hoặc tên đăng nhập");
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("sends a student code to the student login and opens the student area", async () => {
    const logins = serve(() => Response.json({ role: "STUDENT", studentCode: "CT050123", mustChangePin: true }));
    await signIn(" ct050123 ", "482913");
    expect(logins).toEqual([{ path: "/api/student/login", body: { code: "CT050123", pin: "482913" } }]);
    expect(await screen.findByRole("heading", { name: "Đổi PIN" })).toBeInTheDocument();
  });

  it("sends anything else to the admin login and opens the admin area", async () => {
    const logins = serve(() => Response.json({ role: "ADMIN", username: "admin", mustChangePassword: false }));
    await signIn("admin", "a long admin password");
    expect(logins).toEqual([{ path: "/api/admin/login", body: { username: "admin", password: "a long admin password" } }]);
    expect(await screen.findByRole("heading", { name: "Thống kê phòng thí nghiệm" })).toBeInTheDocument();
  });

  it("checks the PIN shape before asking the card", async () => {
    const logins = serve(() => Response.json({}));
    await signIn("CT050123", "12ab");
    expect(await screen.findByRole("alert")).toHaveTextContent(/6 chữ số/);
    expect(screen.getByLabelText("PIN hoặc mật khẩu")).toHaveAttribute("aria-invalid", "true");
    expect(logins).toEqual([]);
  });

  it("catches a mistyped student code instead of trying it as an admin name", async () => {
    const logins = serve(() => Response.json({}));
    await signIn("CT05012", "482913");
    expect(await screen.findByRole("alert")).toHaveTextContent(/CT, DT hoặc AT và 6 chữ số/);
    expect(screen.getByLabelText("Mã sinh viên hoặc tên đăng nhập")).toHaveAttribute("aria-invalid", "true");
    expect(logins).toEqual([]);
  });

  it("shows the server's refusal and clears the secret", async () => {
    serve(() => Response.json({ code: "WRONG_CREDENTIALS", message: "Sai tên đăng nhập hoặc mật khẩu." }, { status: 401 }));
    await signIn("admin", "wrong password");
    expect(await screen.findByText("Sai tên đăng nhập hoặc mật khẩu.")).toBeInTheDocument();
    expect(screen.getByLabelText("PIN hoặc mật khẩu")).toHaveValue("");
  });
});
