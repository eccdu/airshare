import { useState } from "react";
import { HashRouter, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { AdminLoginModal } from "./components/admin/AdminLoginModal";
import { DriveWorkspace } from "./components/drive/DriveWorkspace";
import { PreviewModal } from "./components/preview/PreviewModal";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ClipboardProvider } from "./context/ClipboardContext";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider } from "./context/ToastContext";
import { TransferProvider } from "./context/TransferContext";
import { ActivityPage } from "./pages/ActivityPage";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AuthCallbackPage } from "./pages/AuthCallbackPage";
import { LoginPage } from "./pages/LoginPage";
import type { DriveItem } from "./types/api";

function ProtectedRoutes() {
  const { user, loading, isAdminVerified } = useAuth();
  const navigate = useNavigate();
  const [previewItem, setPreviewItem] = useState<DriveItem | null>(null);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);

  if (loading) {
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--as-text-muted)",
        }}
      >
        Loading AirShare…
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const handleOpenAdmin = () => {
    if (isAdminVerified) navigate("/admin");
    else setAdminLoginOpen(true);
  };

  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to="/drive/root" replace />} />
        <Route
          path="/drive"
          element={<Navigate to="/drive/root" replace />}
        />
        <Route
          path="/drive/:folderId"
          element={
            <DriveWorkspace
              mode="drive"
              onOpenPreview={setPreviewItem}
              onOpenAdminPanel={handleOpenAdmin}
            />
          }
        />
        <Route
          path="/starred"
          element={
            <DriveWorkspace
              mode="starred"
              onOpenPreview={setPreviewItem}
              onOpenAdminPanel={handleOpenAdmin}
            />
          }
        />
        <Route
          path="/trash"
          element={
            <DriveWorkspace
              mode="trash"
              onOpenPreview={setPreviewItem}
              onOpenAdminPanel={handleOpenAdmin}
            />
          }
        />
        <Route
          path="/activity"
          element={<ActivityPage onOpenAdminPanel={handleOpenAdmin} />}
        />
        <Route path="/admin" element={<AdminDashboardPage />} />
        <Route path="*" element={<Navigate to="/drive/root" replace />} />
      </Routes>

      <PreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />
      <AdminLoginModal
        open={adminLoginOpen}
        onClose={() => setAdminLoginOpen(false)}
        onSuccess={() => {
          setAdminLoginOpen(false);
          navigate("/admin");
        }}
      />
    </>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <ClipboardProvider>
            <TransferProvider>
              <HashRouter>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/auth/callback" element={<AuthCallbackPage />} />
                  <Route path="/*" element={<ProtectedRoutes />} />
                </Routes>
              </HashRouter>
            </TransferProvider>
          </ClipboardProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
