import {
  ArrowLeftRight, CreditCard, History, KeyRound, LayoutDashboard, LogOut, LucideIcon, Microscope,
  ReceiptText, ShieldCheck, UserRound, Users,
} from "lucide-react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { mustChange } from "../auth/RequireRole";

type Link = readonly [to: string, label: string, icon: LucideIcon];

/** The last link of each role is its forced-change page, the only one open until the change is done. */
const LINKS: Record<"ADMIN" | "STUDENT", readonly Link[]> = {
  ADMIN: [
    ["/admin", "Tổng quan", LayoutDashboard],
    ["/admin/students", "Sinh viên", Users],
    ["/admin/cards", "Thẻ", CreditCard],
    ["/admin/devices", "Thiết bị", Microscope],
    ["/admin/transactions", "Giao dịch", ReceiptText],
    ["/admin/password", "Đổi mật khẩu", KeyRound],
  ],
  STUDENT: [
    ["/student", "Thẻ của tôi", CreditCard],
    ["/student/borrow", "Mượn / trả", ArrowLeftRight],
    ["/student/profile", "Hồ sơ trên thẻ", UserRound],
    ["/student/history", "Lịch sử", History],
    ["/student/pin", "Đổi PIN", KeyRound],
  ],
};

export function Brand({ subtitle }: { subtitle: string }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true"><CreditCard /></span>
      <span>Lab Card<small>{subtitle}</small></span>
    </span>
  );
}

export function Layout() {
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  if (!me) return null;
  const locked = mustChange(me);
  const admin = me.role === "ADMIN";
  const who = admin ? me.username : me.studentCode;
  const links = LINKS[me.role];

  return (
    <div className="shell">
      <a className="skip" href="#main">Bỏ qua tới nội dung</a>
      <aside className="sidebar">
        <Brand subtitle={admin ? "QUẢN TRỊ" : "SINH VIÊN"} />
        <nav aria-label="Điều hướng">
          <p className="nav-label">Chức năng</p>
          {links.map(([to, label, Icon]) =>
            locked && to !== links[links.length - 1][0]
              ? <span key={to} className="nav-disabled" aria-disabled="true" title={label}><Icon aria-hidden="true" /><span>{label}</span></span>
              : <NavLink key={to} to={to} end title={label}><Icon aria-hidden="true" /><span>{label}</span></NavLink>)}
        </nav>
        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">{who.slice(0, 2).toUpperCase()}</span>
          <div><strong className={admin ? undefined : "mono"}>{who}</strong><small>{admin ? "Quản trị viên" : "Sinh viên"}</small></div>
        </div>
      </aside>
      <div>
        <header className="topbar">
          <span className="breadcrumb">
            {admin ? <ShieldCheck aria-hidden="true" /> : <UserRound aria-hidden="true" />}
            {admin ? "Khu quản trị" : "Khu sinh viên"}
          </span>
          <button className="button ghost" onClick={async () => { await logout(); navigate("/login"); }}>
            <LogOut aria-hidden="true" />Đăng xuất
          </button>
        </header>
        <main id="main" className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
