import { ArrowLeftRight, CreditCard, LucideIcon, RefreshCw, Repeat, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { get } from "../../api/client";
import { Device, Overview, Stats } from "../../api/types";
import { ActivityChart } from "../../components/charts/ActivityChart";
import { CardStatusBar } from "../../components/charts/CardStatusBar";
import { DeviceStockList } from "../../components/charts/DeviceStockList";
import { TopDevicesChart } from "../../components/charts/TopDevicesChart";
import { PageHeading, StatusPill } from "../../components/Feedback";
import { useLoad } from "../../components/useLoad";
import { formatDateTime } from "../../validation";

const WINDOWS = [7, 14, 30] as const;

export function AdminOverview() {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(14);
  const overview = useLoad(() => get<Overview>("/admin/overview"));
  const stats = useLoad(() => get<Stats>(`/admin/stats?days=${days}`), String(days));
  const devices = useLoad(() => get<Device[]>("/admin/devices"));
  const data = overview.data;
  const totals = stats.data?.daily.reduce((sum, day) => ({ borrows: sum.borrows + day.borrows, returns: sum.returns + day.returns }),
    { borrows: 0, returns: 0 });
  const error = overview.error ?? stats.error ?? devices.error;

  return (
    <>
      <PageHeading eyebrow="TỔNG QUAN" title="Thống kê phòng thí nghiệm">
        {data && <StatusPill ok={data.cardService}>{data.cardService ? "Trình mô phỏng thẻ đang chạy" : "Trình mô phỏng thẻ chưa chạy"}</StatusPill>}
        <div className="segmented" role="radiogroup" aria-label="Khoảng thời gian">
          {WINDOWS.map((value) => (
            <label key={value} className={value === days ? "active" : undefined}>
              <input type="radio" name="stats-window" checked={value === days} onChange={() => setDays(value)} />{value} ngày
            </label>
          ))}
        </div>
        <button className="button" onClick={() => void Promise.all([overview.reload(), stats.reload(), devices.reload()])}>
          <RefreshCw aria-hidden="true" />Tải lại
        </button>
      </PageHeading>
      {error && <p className="feedback error" role="alert">{error}</p>}
      {data && (
        <div className="metrics four">
          <Metric icon={Users} label="Sinh viên" value={data.students} />
          <Metric icon={CreditCard} tone="mint" label="Thẻ đang hoạt động" value={data.cards.ACTIVE} hint={`${data.cards.DISABLED} thẻ đã vô hiệu hóa`} />
          <Metric icon={ArrowLeftRight} tone="amber" label="Thiết bị đang cho mượn" value={data.devicesOnLoan} />
          {totals && <Metric icon={Repeat} tone="violet" label={`Giao dịch ${days} ngày`} value={totals.borrows + totals.returns}
            hint={`${totals.borrows} lượt mượn · ${totals.returns} lượt trả`} testId="metric-transactions" />}
        </div>
      )}
      <section className="panel chart-panel" aria-labelledby="activity-title">
        <h2 id="activity-title">Mượn và trả theo ngày</h2>
        <p className="hint">{days} ngày gần nhất, tính theo giờ Việt Nam. Rê chuột lên biểu đồ để xem từng ngày.</p>
        {stats.data && <ActivityChart daily={stats.data.daily} />}
      </section>
      <div className="work-grid">
        <section className="panel chart-panel" aria-labelledby="top-title">
          <h2 id="top-title">Thiết bị được mượn nhiều nhất</h2>
          <p className="hint">Số lượt mượn trong {days} ngày gần nhất.</p>
          {stats.data && <TopDevicesChart devices={stats.data.topDevices} />}
        </section>
        <section className="panel chart-panel" aria-labelledby="stock-title">
          <h2 id="stock-title">Tồn kho thiết bị</h2>
          <p className="hint">Phần tô màu là số đang cho mượn.</p>
          {devices.data && <DeviceStockList devices={devices.data} />}
        </section>
      </div>
      {data && (
        <div className="overview-grid three">
          <section className="panel" aria-labelledby="cards-title">
            <h2 id="cards-title">Thẻ theo trạng thái</h2>
            <CardStatusBar cards={data.cards} />
          </section>
          <section className="panel" aria-labelledby="locked-title">
            <h2 id="locked-title">Đăng nhập bị dừng</h2>
            <p className="hint">Sinh viên nhập sai PIN 2 lần liên tiếp. Vào trang Thẻ, bấm “Mở khóa” để cấp PIN mới.</p>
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
      )}
    </>
  );
}

function Metric({ icon: Icon, tone, label, value, hint, testId }: {
  icon: LucideIcon; tone?: "mint" | "amber" | "violet"; label: string; value: number; hint?: string; testId?: string;
}) {
  return (
    <div className="metric">
      <span className={tone ? `icon-tile ${tone}` : "icon-tile"} aria-hidden="true"><Icon /></span>
      <div><span>{label}</span><strong data-testid={testId}>{value}</strong>{hint && <small>{hint}</small>}</div>
    </div>
  );
}
