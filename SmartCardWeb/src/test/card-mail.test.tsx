import { UiProvider } from "../components/ui/ui-provider";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OneTimeSecretDialog } from "../components/OneTimeSecretDialog";
import { AdminCards } from "../pages/admin/AdminCards";

afterEach(() => vi.restoreAllMocks());

describe("card mail notice in the PIN dialog", () => {
  it("says where the PIN is mailed", () => {
    render(<OneTimeSecretDialog title="PIN" secret="482913" note="Đưa cho sinh viên."
      mail={{ email: "ct050123@actvn.edu.vn", queued: true, warning: null }} onClose={() => undefined} />);
    expect(screen.getByText(/ct050123@actvn\.edu\.vn/)).toBeInTheDocument();
  });

  it("shows the warning when the mail will not be sent", () => {
    render(<OneTimeSecretDialog title="PIN" secret="482913" note="Đưa cho sinh viên."
      mail={{ email: "ct050123@actvn.edu.vn", queued: false, warning: "Chưa cấu hình SMTP nên không gửi thư." }} onClose={() => undefined} />);
    expect(screen.getByRole("status")).toHaveTextContent("Chưa cấu hình SMTP");
  });
});

describe("cards page mail column", () => {
  const card = (id: string, code: string, mail: unknown) => ({
    id, studentCode: code, studentName: "SV", instanceAid: "A", publicKey: "04", counter: 0,
    status: "ACTIVE", createdAt: "2026-12-17T04:00:00Z", removedAt: null, mail,
  });

  it("shows sent, sending, failed with its reason, and no mail", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json([
      card("CARD-1", "CT050123", { status: "SENT", email: "ct050123@actvn.edu.vn", error: null, updatedAt: "2026-12-17T04:00:00Z" }),
      card("CARD-2", "CT050124", { status: "PENDING", email: "ct050124@actvn.edu.vn", error: null, updatedAt: "2026-12-17T04:00:00Z" }),
      card("CARD-3", "CT050125", { status: "FAILED", email: "ct050125@actvn.edu.vn", error: "550 Mailbox not found", updatedAt: "2026-12-17T04:00:00Z" }),
      card("CARD-4", "CT050126", null),
    ]));
    render(<UiProvider><AdminCards /></UiProvider>);
    expect(await screen.findByText("Đã gửi")).toBeInTheDocument();
    expect(screen.getByText("Đang gửi")).toBeInTheDocument();
    expect(screen.getByText("Chưa gửi được")).toBeInTheDocument();
    expect(screen.getByText(/550 Mailbox not found/)).toBeInTheDocument();
    expect(screen.getByText("Không gửi")).toBeInTheDocument();
  });
});
