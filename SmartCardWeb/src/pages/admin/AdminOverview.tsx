import { ArrowLeftRight, CreditCard, LucideIcon, RefreshCw, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { get } from "../../api/client";
import { Overview } from "../../api/types";
import { PageHeading, StatusPill } from "../../components/Feedback";
import { useLoad } from "../../components/useLoad";
import { formatDateTime } from "../../validation";

export function AdminOverview() {
  const { data, error, reload } = useLoad(() => get<Overview>("/admin/overview"));

  return (
    <>
      <PageHeading eyebrow="TỔNG QUAN" title="Phòng thí nghiệm hôm nay">
        {data && <StatusPill ok={data.cardService}>{data.cardService ? "Trình mô phỏng thẻ đang chạy" : "Trình mô phỏng thẻ chưa chạy"}</StatusPill>}
        <button className="button" onClick={() => void reload()}><RefreshCw aria-hidden="true" />Tải lại</button>
      </PageHeading>
      {error && <p className="feedback error" role="alert">{error}</p>}
      {data && (
        <>
          <div className="metrics">
            <Metric icon={Users} label="Sinh viên" value={data.students} />
            <Metric icon={CreditCard} tone="mint" label="Thẻ đang hoạt động" value={data.cards.ACTIVE} hint={`${data.cards.DISABLED} thẻ chưa kích hoạt / bị khóa`} />
            <Metric icon={ArrowLeftRight} tone="amber" label="Thiết bị đang cho mượn" value={data.devicesOnLoan} />
          </div>
          <div className="work-grid">
            <section className="panel" aria-labelledby="locked-title">
              <h2 id="locked-title">Đăng nhập bị dừng</h2>
              <p className="hint">Sinh viên nhập sai PIN 2 lần liên tiếp. Thẻ chỉ còn 1 lần thử nên đăng nhập bị dừng; vào trang Thẻ và bấm “Mở khóa” để cấp PIN mới.</p>
              {data.lockedLogins.length === 0 ? <p className="empty">Không có.</p> : (
                <ul className="plain-list">
                  {data.lockedLogins.map((lock) => (
                    <li key={lock.studentCode}><strong className="mono">{lock.studentCode}</strong> · lần sai gần nhất {formatDateTime(lock.lastFailedAt)}</li>
                  ))}
                </ul>
              )}
              <Link to="/admin/cards">Tới trang Thẻ</Link>
            </section>
            <section className="panel" aria-labelledby="mismatch-title">
              <h2 id="mismatch-title">Đối chiếu tồn kho</h2>
              <p className="hint">Số đang cho mượn theo tồn kho phải bằng số theo sổ giao dịch.</p>
              {data.stockMismatches.length === 0 ? <p className="empty">Khớp hoàn toàn.</p> : (
                <ul className="plain-list">
                  {data.stockMismatches.map((m) => (
                    <li key={m.deviceId}>{m.name}: tồn kho ghi {m.onLoanByStock}, sổ giao dịch ghi {m.onLoanByLedger}</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}

function Metric({ icon: Icon, tone, label, value, hint }: { icon: LucideIcon; tone?: "mint" | "amber"; label: string; value: number; hint?: string }) {
  return (
    <div className="metric">
      <span className={tone ? `icon-tile ${tone}` : "icon-tile"} aria-hidden="true"><Icon /></span>
      <div><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>
    </div>
  );
}
