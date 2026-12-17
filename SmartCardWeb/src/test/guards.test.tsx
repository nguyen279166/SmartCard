import { UiProvider } from "../components/ui/ui-provider";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { Me } from "../api/types";
import { App } from "../App";
import { AuthProvider } from "../auth/AuthProvider";

/** Mocks the API at the fetch boundary: /auth/me answers `me`, everything else returns empty data. */
function serve(me: Me | null) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/api/auth/me")) {
      return me ? Response.json(me) : Response.json({ code: "UNAUTHENTICATED", message: "Hãy đăng nhập." }, { status: 401 });
    }
    if (url.includes("/transactions") || url.includes("/admin/students")) return Response.json({ items: [], total: 0, page: 1, pageSize: 25 });
    if (url.includes("/admin/stats")) return Response.json({ days: 14, daily: [], topDevices: [] });
    if (url.includes("/admin/overview")) {
      return Response.json({ students: 0, cards: { ACTIVE: 0, DISABLED: 0, REMOVED: 0 }, devicesOnLoan: 0, stockMismatches: [], lockedLogins: [], cardService: true });
    }
    return Response.json([]);
  });
}

function open(path: string) {
  render(<MemoryRouter initialEntries={[path]}><UiProvider><AuthProvider><App /></AuthProvider></UiProvider></MemoryRouter>);
}

const admin: Me = { role: "ADMIN", username: "admin", mustChangePassword: false };
const student: Me = { role: "STUDENT", studentCode: "CT050123", mustChangePin: false };

describe("route guards", () => {
  it("sends a signed-out visitor to the login page", async () => {
    serve(null);
    open("/admin/cards");
    expect(await screen.findByRole("heading", { name: "Đăng nhập" })).toBeInTheDocument();
  });

  it("keeps a student out of the admin area", async () => {
    serve(student);
    open("/admin/students");
    expect(await screen.findByRole("heading", { name: "Thẻ của tôi" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sinh viên" })).not.toBeInTheDocument();
  });

  it("keeps an admin out of the student area", async () => {
    serve(admin);
    open("/student/borrow");
    expect(await screen.findByRole("heading", { name: "Thống kê phòng thí nghiệm" })).toBeInTheDocument();
  });

  it("forces an admin with the seeded password to the password page", async () => {
    serve({ ...admin, mustChangePassword: true });
    open("/admin/students");
    expect(await screen.findByRole("heading", { name: "Đổi mật khẩu" })).toBeInTheDocument();
    expect(screen.getByText(/lần đăng nhập đầu tiên/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sinh viên" })).not.toBeInTheDocument();
  });

  it("forces a student with the default PIN to the PIN page", async () => {
    serve({ ...student, mustChangePin: true });
    open("/student/borrow");
    expect(await screen.findByRole("heading", { name: "Đổi PIN" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Mượn / trả" })).not.toBeInTheDocument();
  });

  it("lets a ready admin open admin pages", async () => {
    serve(admin);
    open("/admin/students");
    expect(await screen.findByRole("heading", { name: "Sinh viên" })).toBeInTheDocument();
  });
});
