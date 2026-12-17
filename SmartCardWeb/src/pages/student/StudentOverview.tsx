import { Link } from "react-router-dom";
import { get } from "../../api/client";
import { StudentMe } from "../../api/types";
import { PageHeading } from "../../components/Feedback";
import { useLoad } from "../../components/useLoad";

export function useStudentMe() {
  return useLoad(() => get<StudentMe>("/student/me"));
}

export function StudentOverview() {
  const { data, error, loading } = useStudentMe();

  return (
    <>
      <PageHeading eyebrow="THẺ CỦA TÔI" title={data ? `Xin chào, ${data.fullName}` : "Thẻ của tôi"} />
      {loading && !data && <p className="data-status" role="status">Đang đọc thẻ…</p>}
      {error && <p className="feedback error" role="alert">{error}</p>}
      {data && (
        <>
          <ReconcileWarning reconcile={data.reconcile} />
          <div className="overview-grid">
            <section className="card-hero" aria-label="Thẻ sinh viên">
              <div className="hero-top">
                <div><p className="eyebrow">THẺ PHÒNG THÍ NGHIỆM</p><h2>{data.fullName}</h2></div>
                <span className="pill hero-pill good">Đang hoạt động</span>
              </div>
              <div className="hero-bottom">
                <div><p className="hero-label">MÃ SINH VIÊN</p><strong className="mono">{data.studentCode}</strong></div>
                <div><p className="hero-label">GIAO DỊCH ĐÃ KÝ</p><strong>{data.card.counter}</strong></div>
              </div>
            </section>
            <section className="panel" aria-labelledby="holding-title">
              <h2 id="holding-title">Đang mượn</h2>
              {data.holding.length === 0 ? <p className="empty">Bạn chưa mượn thiết bị nào.</p> : (
                <ul className="device-list plain-list">
                  {data.holding.map((item) => <li key={item.cardCode} className="device">{item.name}<small className="mono">{item.cardCode}</small></li>)}
                </ul>
              )}
              <p><Link to="/student/borrow">Mượn hoặc trả thiết bị</Link></p>
            </section>
          </div>
        </>
      )}
    </>
  );
}

export function ReconcileWarning({ reconcile }: { reconcile: StudentMe["reconcile"] }) {
  const differs = reconcile.onCardOnly.length > 0 || reconcile.inLedgerOnly.length > 0 || reconcile.cardCounterAhead;
  if (!differs) return null;
  return (
    <p className="feedback error" role="alert">
      Thẻ và sổ giao dịch đang lệch nhau
      {reconcile.onCardOnly.length > 0 && ` (thẻ ghi đang mượn ${reconcile.onCardOnly.join(", ")} nhưng sổ không có)`}
      {reconcile.inLedgerOnly.length > 0 && ` (sổ ghi đang mượn ${reconcile.inLedgerOnly.join(", ")} nhưng thẻ không có)`}
      . Có thể một lần mượn/trả bị gián đoạn; hãy báo quản trị viên.
    </p>
  );
}
