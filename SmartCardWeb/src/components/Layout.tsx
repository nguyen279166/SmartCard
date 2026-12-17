import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { mustChange } from "../auth/RequireRole";

const LINKS = {
  ADMIN: [
    ["/admin", "Tổng quan"],
    ["/admin/students", "Sinh viên"],
    ["/admin/cards", "Thẻ"],
    ["/admin/devices", "Thiết bị"],
    ["/admin/transactions", "Giao dịch"],
    ["/admin/password", "Đổi mật khẩu"],
  ],
  STUDENT: [
    ["/student", "Thẻ của tôi"],
    ["/student/borrow", "Mượn / trả"],
    ["/student/profile", "Hồ sơ trên thẻ"],
    ["/student/history", "Lịch sử"],
    ["/student/pin", "Đổi PIN"],
  ],
} as const;

export function Layout() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  if (!me) return null;
  const locked = mustChange(me);
  const who = me.role === "ADMIN" ? me.username : me.studentCode;

  return (
    <div className="shell">
      <a className="skip" href="#main">Bỏ qua tới nội dung</a>
      <aside className="sidebar">
        <span className="brand"><span className="brand-mark" aria-hidden="true">LC</span>
          <span>Lab Card<small>{me.role === "ADMIN" ? "QUẢN TRỊ" : "SINH VIÊN"}</small></span>
        </span>
        <nav aria-label="Điều hướng">
          <p className="nav-label">CHỨC NĂNG</p>
          {LINKS[me.role].map(([to, label]) =>
            locked && to !== LINKS[me.role].at(-1)![0]
              ? <span key={to} className="nav-disabled" aria-disabled="true">{label}</span>
              : <NavLink key={to} to={to} end>{label}</NavLink>)}
        </nav>
        <div className="sidebar-footer">
          <div><strong>{who}</strong><small>{me.role === "ADMIN" ? "Quản trị viên" : "Sinh viên"}</small></div>
        </div>
      </aside>
      <div>
        <header className="topbar">
          <span className="breadcrumb">{me.role === "ADMIN" ? "Khu quản trị" : "Khu sinh viên"}</span>
          <button className="button ghost" onClick={async () => { await logout(); navigate("/login"); }}>Đăng xuất</button>
        </header>
        <main id="main" className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
