import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { UiProvider } from "../components/ui/ui-provider";
import { AdminOverview } from "../pages/admin/AdminOverview";

const overview = {
  students: 20, cards: { ACTIVE: 6, DISABLED: 1, REMOVED: 2 }, devicesOnLoan: 4,
  stockMismatches: [], lockedLogins: [], cardService: true,
};
const days = (n: number) => Array.from({ length: n }, (_, i) => ({
  date: `2026-12-${String(i + 1).padStart(2, "0")}`, borrows: i === n - 1 ? 5 : 1, returns: i === n - 1 ? 2 : 0,
}));
const devices = [
  { id: 1, cardCode: "OSC1", name: "Máy hiện sóng", total: 5, available: 2, archived: false },
  { id: 2, cardCode: "ARD1", name: "Bộ kit Arduino", total: 10, available: 9, archived: false },
];

function mockApi() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/admin/stats")) {
      const n = Number(new URL(url, "http://x").searchParams.get("days"));
      return Response.json({ days: n, daily: days(n), topDevices: [{ deviceId: 1, name: "Máy hiện sóng", borrows: 7 }] });
    }
    if (url.includes("/admin/devices")) return Response.json(devices);
    return Response.json(overview);
  });
}

const renderPage = () => render(<UiProvider><MemoryRouter><AdminOverview /></MemoryRouter></UiProvider>);

describe("admin overview statistics", () => {
  it("totals the window's transactions and switches the window", async () => {
    const fetchSpy = mockApi();
    renderPage();
    // 14 days: 13 × (1 + 0) + (5 + 2) = 20
    expect(await screen.findByText("Giao dịch 14 ngày")).toBeInTheDocument();
    expect(screen.getByTestId("metric-transactions")).toHaveTextContent("20");
    await userEvent.click(screen.getByRole("radio", { name: "7 ngày" }));
    expect(await screen.findByText("Giao dịch 7 ngày")).toBeInTheDocument();
    expect(screen.getByTestId("metric-transactions")).toHaveTextContent("13");
    expect(fetchSpy.mock.calls.some(([u]) => String(u).endsWith("/admin/stats?days=7"))).toBe(true);
  });

  it("offers the daily numbers as a table, and labels card and stock figures in text", async () => {
    mockApi();
    renderPage();
    const table = await screen.findByRole("table", { name: "Mượn và trả theo ngày" });
    const last = within(table).getAllByRole("row").at(-1)!;
    expect(last).toHaveTextContent("14/12");
    expect(last).toHaveTextContent("5");
    expect(last).toHaveTextContent("2");
    const cards = screen.getByRole("list", { name: "Trạng thái thẻ" });
    expect(cards).toHaveTextContent("Đang hoạt động6");
    expect(cards).toHaveTextContent("Đã vô hiệu hóa1");
    expect(cards).toHaveTextContent("Đã gỡ2");
    const stock = screen.getByRole("list", { name: "Tồn kho thiết bị" });
    expect(stock).toHaveTextContent("Máy hiện sóng");
    expect(stock).toHaveTextContent("3 / 5 đang cho mượn");
  });

  it("says so when there is no activity instead of drawing an empty chart", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/admin/stats")) return Response.json({ days: 14, daily: days(14).map((d) => ({ ...d, borrows: 0, returns: 0 })), topDevices: [] });
      if (url.includes("/admin/devices")) return Response.json([]);
      return Response.json(overview);
    });
    renderPage();
    expect(await screen.findByText("Chưa có giao dịch nào trong 14 ngày qua.")).toBeInTheDocument();
    expect(screen.getByText("Chưa có thiết bị nào được mượn.")).toBeInTheDocument();
  });
});
