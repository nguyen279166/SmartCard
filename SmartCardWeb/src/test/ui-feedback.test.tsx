import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UiProvider, useUi } from "../components/ui/ui-provider";
import { useAction } from "../components/useLoad";
import { AdminCards } from "../pages/admin/AdminCards";
import { AdminDevices } from "../pages/admin/AdminDevices";

afterEach(() => vi.restoreAllMocks());

function Probe({ run }: { run(ui: ReturnType<typeof useUi>): Promise<unknown> }) {
  const ui = useUi();
  const [result, setResult] = useState("none");
  return <><button onClick={async () => setResult(JSON.stringify(await run(ui)))}>open</button><output>{result}</output></>;
}
const withUi = (node: React.ReactNode) => render(<UiProvider>{node}</UiProvider>);

describe("confirm modal", () => {
  it("resolves true on confirm, false on cancel, and shows the warning text", async () => {
    withUi(<Probe run={(ui) => ui.confirm({ title: "Gỡ thẻ?", description: "Applet sẽ bị xóa.", confirmLabel: "Gỡ thẻ", tone: "danger" })} />);
    await userEvent.click(screen.getByText("open"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Applet sẽ bị xóa.");
    await userEvent.click(screen.getByRole("button", { name: "Gỡ thẻ" }));
    expect(screen.getByText("true")).toBeInTheDocument();
    await userEvent.click(screen.getByText("open"));
    await userEvent.click(await screen.findByRole("button", { name: "Hủy" }));
    expect(await screen.findByText("false")).toBeInTheDocument();
  });

  it("Escape counts as cancel", async () => {
    withUi(<Probe run={(ui) => ui.confirm({ title: "Chắc chưa?", description: "x" })} />);
    await userEvent.click(screen.getByText("open"));
    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByText("false")).toBeInTheDocument();
  });
});

describe("prompt modal", () => {
  it("keeps the dialog open with an inline error until the value is valid", async () => {
    withUi(<Probe run={(ui) => ui.prompt({ title: "Đổi tên", label: "Tên", defaultValue: "Cũ",
      validate: (v) => (v.trim() ? null : "Tên không được trống") })} />);
    await userEvent.click(screen.getByText("open"));
    const input = await screen.findByLabelText("Tên");
    expect(input).toHaveValue("Cũ");
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(screen.getByText("Tên không được trống")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.type(input, "Mới");
    await userEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText('"Mới"')).toBeInTheDocument();
  });

  it("resolves null when cancelled", async () => {
    withUi(<Probe run={(ui) => ui.prompt({ title: "Đổi tên", label: "Tên" })} />);
    await userEvent.click(screen.getByText("open"));
    await userEvent.click(await screen.findByRole("button", { name: "Hủy" }));
    expect(await screen.findByText("null")).toBeInTheDocument();
  });
});

describe("toasts from actions", () => {
  function Action({ fail }: { fail?: boolean }) {
    const action = useAction();
    return <button onClick={() => void action.run(async () => { if (fail) throw new Error("x"); }, "Đã lưu.")}>go</button>;
  }

  it("shows success and error as toasts", async () => {
    withUi(<><Action /><Action fail /></>);
    const [ok, bad] = screen.getAllByText("go");
    await userEvent.click(ok);
    expect(await screen.findByText("Đã lưu.")).toBeInTheDocument();
    await userEvent.click(bad);
    expect(await screen.findByText("Thao tác thất bại.")).toBeInTheDocument();
  });
});

describe("pages use the modals, never the browser's", () => {
  const card = { id: "CARD-1", studentCode: "CT050123", studentName: "An", instanceAid: "A", publicKey: "04", counter: 0,
    status: "ACTIVE", createdAt: "2026-12-17T04:00:00Z", removedAt: null, mail: null };

  it("unblocking a card asks in a modal; cancel sends nothing", async () => {
    const native = vi.spyOn(window, "confirm");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) =>
      init?.method === "POST" ? Response.json({ defaultPin: "482913", mail: { email: "x", queued: true, warning: null } }) : Response.json([card]));
    withUi(<AdminCards />);
    await userEvent.click(await screen.findByRole("button", { name: "Mở khóa" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("CT050123");
    await userEvent.click(screen.getByRole("button", { name: "Hủy" }));
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Mở khóa" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Mở khóa thẻ" }));
    await waitFor(() => expect(fetchSpy.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true));
    expect(native).not.toHaveBeenCalled();
  });

  it("editing a device total refuses a bad number before calling the API", async () => {
    const native = vi.spyOn(window, "prompt");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json([{ id: 1, cardCode: "OSC1", name: "Máy hiện sóng", total: 5, available: 2, archived: false }]));
    withUi(<AdminDevices />);
    await userEvent.click(await screen.findByRole("button", { name: "Sửa số lượng" }));
    const input = await screen.findByLabelText(/Tổng số/);
    await userEvent.clear(input);
    await userEvent.type(input, "2");
    await userEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(screen.getByText(/ít nhất 3/)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    expect(native).not.toHaveBeenCalled();
  });
});
