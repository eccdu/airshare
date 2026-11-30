import { useEffect, useState } from "react";
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { AdminLoginModal } from "./components/admin/AdminLoginModal";
import { DriveWorkspace } from "./components/drive/DriveWorkspace";
import { PreviewModal } from "./components/preview/PreviewModal";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ClipboardProvider } from "./context/ClipboardContext";
import { PwaProvider } from "./context/PwaContext";
import { ThemeProvider } from "./context/ThemeContext";
import { ToastProvider, useToast } from "./context/ToastContext";
import { TransferProvider } from "./context/TransferContext";
import { ActivityPage } from "./pages/ActivityPage";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";
import { AuthCallbackPage } from "./pages/AuthCallbackPage";
import { LoginPage } from "./pages/LoginPage";
import type { DriveItem } from "./types/api";

function ProtectedRoutes() {
  const { user, loading, isAdminVerified } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [previewItem, setPreviewItem] = useState<DriveItem | null>(null);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const connected = params.get("drive_connected");
    const driveErr = params.get("drive_error");
    if (!connected && !driveErr) return;

    if (window.opener && window.opener !== window) {
      window.opener.postMessage(
        connected
          ? { type: "airshare_drive_connected" }
          : { type: "airshare_drive_error", error: driveErr },
        window.location.origin
      );
      window.close();
      return;
    }

    if (connected) {
      pushToast("Google Drive storage account connected. Unlock Admin Panel to verify.", "success");
    } else if (driveErr) {
      pushToast(`Drive OAuth failed: ${driveErr}`, "error");
    }
  }, [location.search, pushToast]);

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
        <PwaProvider>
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
        </PwaProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
