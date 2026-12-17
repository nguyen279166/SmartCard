import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/AuthProvider";
import { HOME, RequireRole } from "./auth/RequireRole";
import { Layout } from "./components/Layout";
import { AdminCards } from "./pages/admin/AdminCards";
import { AdminDevices } from "./pages/admin/AdminDevices";
import { AdminOverview } from "./pages/admin/AdminOverview";
import { AdminStudents } from "./pages/admin/AdminStudents";
import { AdminTransactions } from "./pages/admin/AdminTransactions";
import { AdminChangePassword, StudentChangePin } from "./pages/ChangeSecretPages";
import { LoginPage } from "./pages/LoginPage";
import { StudentBorrowReturn } from "./pages/student/StudentBorrowReturn";
import { StudentHistory } from "./pages/student/StudentHistory";
import { StudentOverview } from "./pages/student/StudentOverview";
import { StudentProfile } from "./pages/student/StudentProfile";

function Home() {
  const { me, loading } = useAuth();
  if (loading) return <p className="data-status" role="status">Đang tải…</p>;
  return <Navigate to={me ? HOME[me.role] : "/login"} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/admin" element={<RequireRole role="ADMIN"><Layout /></RequireRole>}>
        <Route index element={<AdminOverview />} />
        <Route path="students" element={<AdminStudents />} />
        <Route path="cards" element={<AdminCards />} />
        <Route path="devices" element={<AdminDevices />} />
        <Route path="transactions" element={<AdminTransactions />} />
        <Route path="password" element={<AdminChangePassword />} />
      </Route>
      <Route path="/student" element={<RequireRole role="STUDENT"><Layout /></RequireRole>}>
        <Route index element={<StudentOverview />} />
        <Route path="borrow" element={<StudentBorrowReturn />} />
        <Route path="profile" element={<StudentProfile />} />
        <Route path="history" element={<StudentHistory />} />
        <Route path="pin" element={<StudentChangePin />} />
      </Route>
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
