import { ChevronLeft, ChevronRight } from "lucide-react";
import { ReactNode } from "react";

export function Feedback({ message }: { message: { kind: "ok" | "error"; text: string } | null }) {
  if (!message) return null;
  return (
    <p className={message.kind === "error" ? "feedback error" : "feedback"} role={message.kind === "error" ? "alert" : "status"}>
      {message.text}
    </p>
  );
}

export function PageHeading({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

export function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage(page: number): void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pagination">
      <span>{total} dòng · trang {page}/{pages}</span>
      <div className="button-row">
        <button className="button" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft aria-hidden="true" />Trước</button>
        <button className="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau<ChevronRight aria-hidden="true" /></button>
      </div>
    </div>
  );
}

export function StatusPill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={ok ? "pill good" : "pill bad"}>{children}</span>;
}
