import { UiProvider } from "../components/ui/ui-provider";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OneTimeSecretDialog } from "../components/OneTimeSecretDialog";
import { AdminStudents } from "../pages/admin/AdminStudents";
import { isWeakPin, newPinError, studentCodeError } from "../validation";

describe("validation", () => {
  it("accepts only CT, DT or AT followed by 6 digits", () => {
    for (const ok of ["CT050123", "DT000001", "AT999999"]) expect(studentCodeError(ok)).toBeNull();
    for (const bad of ["ct050123", "BT050123", "CT05012", "CT0501234", "", "CT05O123"]) expect(studentCodeError(bad)).not.toBeNull();
  });

  it("rejects weak, unchanged and mismatched new PINs", () => {
    for (const weak of ["000000", "123456", "654321", "901234"]) expect(isWeakPin(weak)).toBe(true);
    for (const fine of ["246810", "135790", "520941"]) expect(isWeakPin(fine)).toBe(false);
    expect(newPinError("246810", "246810", "246810")).toMatch(/khác/);
    expect(newPinError("246810", "520941", "520942")).toMatch(/không khớp/);
    expect(newPinError("246810", "52094", "52094")).toMatch(/6 chữ số/);
    expect(newPinError("246810", "520941", "520941")).toBeNull();
  });
});

describe("one-time PIN dialog", () => {
  function Harness() {
    const [secret, setSecret] = useState<string | null>("482913");
    return <OneTimeSecretDialog title="PIN của CT050123" secret={secret} note="Đưa cho sinh viên." onClose={() => setSecret(null)} />;
  }

  it("shows the PIN once and forgets it when closed", async () => {
    render(<Harness />);
    expect(screen.getByLabelText("PIN mặc định")).toHaveTextContent("482913");
    await userEvent.click(screen.getByRole("button", { name: /đóng/i }));
    expect(screen.queryByText("482913")).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("482913");
  });
});

describe("add student form", () => {
  it("checks the student code before calling the API", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).includes("/admin/students?") || String(input).endsWith("/admin/students")
        ? Response.json({ items: [], total: 0, page: 1, pageSize: 25 })
        : Response.json([]));
    render(<UiProvider><AdminStudents /></UiProvider>);
    const form = screen.getByRole("form", { name: "Thêm sinh viên" });
    await userEvent.type(screen.getAllByLabelText("Mã sinh viên")[0], "xt12");
    await userEvent.type(screen.getByLabelText("Họ tên"), "Nguyễn An");
    const callsBefore = fetchSpy.mock.calls.length;
    await userEvent.click(form.querySelector("button")!);
    expect(screen.getByText(/CT, DT hoặc AT và 6 chữ số/)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.slice(callsBefore).some(([, init]) => init?.method === "POST")).toBe(false);
  });
});
