import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Me } from "../api/types";
import { useAuth } from "./AuthProvider";

export const HOME: Record<Me["role"], string> = { ADMIN: "/admin", STUDENT: "/student" };
export const FORCED_CHANGE: Record<Me["role"], string> = { ADMIN: "/admin/password", STUDENT: "/student/pin" };

export function mustChange(me: Me): boolean {
  return me.role === "ADMIN" ? me.mustChangePassword : me.mustChangePin;
}

/**
 * Lets through only the given role. While the seeded password or default PIN is unchanged, every
 * page of that area sends the user to the change screen (the API refuses the rest anyway).
 */
export function RequireRole({ role, children }: { role: Me["role"]; children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="data-status" role="status">Đang tải…</p>;
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (me.role !== role) return <Navigate to={HOME[me.role]} replace />;
  if (mustChange(me) && location.pathname !== FORCED_CHANGE[role]) return <Navigate to={FORCED_CHANGE[role]} replace />;
  return <>{children}</>;
}
