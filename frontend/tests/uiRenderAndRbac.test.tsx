import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ContextMenu } from "../src/components/drive/ContextMenu";
import { AuthProvider } from "../src/context/AuthContext";
import { ThemeProvider } from "../src/context/ThemeContext";
import { ToastProvider } from "../src/context/ToastContext";
import { AdminDashboardPage } from "../src/pages/AdminDashboardPage";
import { LoginPage } from "../src/pages/LoginPage";
import type { DriveItem } from "../src/types/api";

function makeDriveItem(overrides: Partial<DriveItem>): DriveItem {
  const now = Date.now();
  return {
    driveId: "file-1",
    name: "Syllabus.pdf",
    extension: "pdf",
    mimeType: "application/pdf",
    isFolder: false,
    parentId: "root",
    driveSpaceId: null,
    sizeBytes: 1024,
    md5Checksum: null,
    createdTime: now,
    modifiedTime: now,
    uploadedBy: "bob@eccdu.com",
    isTrashed: false,
    trashedBy: null,
    trashedAt: null,
    webViewLink: "https://drive.google.com/file/d/file-1/view",
    webContentLink: null,
    thumbnailLink: null,
    hasThumbnail: false,
    syncedAt: now,
    starred: false,
    publicShareLink: null,
    ...overrides,
  };
}

describe("UI Login and RBAC ContextMenu rendering", () => {
  it("renders LoginPage with sole Continue with Google CTA, Remember Me, and Ashikul Islam Khan footer", () => {
    render(
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(screen.getByText("Keep me signed in for 90 days")).toBeInTheDocument();
    expect(
      screen.getByText("© 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.")
    ).toBeInTheDocument();
  });

  it("disables Rename, Move, Cut, Share, and Delete for regular user on another user's or pre-existing file, and hides Delete forever in Trash", () => {
    const noop = vi.fn();
    const otherUserItem = makeDriveItem({ uploadedBy: null });

    const { rerender } = render(
      <ContextMenu
        menu={{ x: 10, y: 10, item: otherUserItem, selectedCount: 1 }}
        isTrashView={false}
        hasClipboard={false}
        userEmail="alice@econ.du.ac.bd"
        userRole="user"
        onClose={noop}
        onOpen={noop}
        onPreview={noop}
        onDownload={noop}
        onRename={noop}
        onMove={noop}
        onCopy={noop}
        onCut={noop}
        onPaste={noop}
        onDelete={noop}
        onRestore={noop}
        onPermanentDelete={noop}
        onDetails={noop}
        onShare={noop}
        onCopyLink={noop}
        onVersionHistory={noop}
        onToggleStar={noop}
      />
    );

    expect(screen.getByText("Preview").closest("button")).not.toBeDisabled();
    expect(screen.getByText("Copy").closest("button")).not.toBeDisabled();
    expect(screen.getByText("Rename").closest("button")).toBeDisabled();
    expect(screen.getByText("Move").closest("button")).toBeDisabled();
    expect(screen.getByText("Cut").closest("button")).toBeDisabled();
    expect(screen.getByText("Share").closest("button")).toBeDisabled();
    expect(screen.getByText("Delete").closest("button")).toBeDisabled();

    rerender(
      <ContextMenu
        menu={{ x: 10, y: 10, item: makeDriveItem({ isTrashed: true, trashedBy: "alice@econ.du.ac.bd" }), selectedCount: 1 }}
        isTrashView={true}
        hasClipboard={false}
        userEmail="alice@econ.du.ac.bd"
        userRole="user"
        onClose={noop}
        onOpen={noop}
        onPreview={noop}
        onDownload={noop}
        onRename={noop}
        onMove={noop}
        onCopy={noop}
        onCut={noop}
        onPaste={noop}
        onDelete={noop}
        onRestore={noop}
        onPermanentDelete={noop}
        onDetails={noop}
        onShare={noop}
        onCopyLink={noop}
        onVersionHistory={noop}
        onToggleStar={noop}
      />
    );

    expect(screen.getByText("Restore")).toBeInTheDocument();
    expect(screen.queryByText("Delete forever")).not.toBeInTheDocument();
  });

  it("preserves trailing newlines and commas while editing Admin Access Control lists", async () => {
    const mockAuth = {
      api: {
        getAdminStats: vi.fn().mockResolvedValue({
          totalUsers: 2,
          totalAdmins: 1,
          storageUsedBytes: 1024,
          totalFiles: 1,
          totalFolders: 1,
          uploadsToday: 0,
          downloadsToday: 0,
          mostActiveUsers: [],
        }),
        getAdminAuditLogs: vi.fn().mockResolvedValue({ logs: [], total: 0 }),
        getAdminAccess: vi.fn().mockResolvedValue({
          domainWhitelist: ["@econ.du.ac.bd"],
          userWhitelist: ["inboxashikulislam@gmail.com"],
          domainBlocklist: [],
          userBlocklist: [],
        }),
        listAdmins: vi.fn().mockResolvedValue([]),
        getAdminStorageConfig: vi.fn().mockResolvedValue({
          provider: "google_drive",
          accountEmail: "mail.airshare@gmail.com",
          clientId: "",
          hasClientSecret: true,
          hasRefreshToken: true,
          rootFolderId: "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v",
          allowedRootFolderName: "AirShare",
          driveId: null,
        }),
        getAdminSystemConfig: vi.fn().mockResolvedValue({
          apiPublicUrl: "https://airshare-api.example.workers.dev",
          allowedOrigins: ["https://eccdu.github.io"],
          sessionDays: 90,
          trashRetentionDays: 30,
          uploadChunkBytes: 8388608,
          rateLimitPerMin: 180,
        }),
        updateAdminAccess: vi.fn().mockResolvedValue({
          domainWhitelist: ["@econ.du.ac.bd", "@eccdu.com"],
          userWhitelist: ["inboxashikulislam@gmail.com"],
          domainBlocklist: [],
          userBlocklist: [],
        }),
      },
      adminRole: "super_admin",
      isAdminVerified: true,
      clearAdminSession: vi.fn(),
    };

    const AuthCtxMod = await import("../src/context/AuthContext");
    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue(mockAuth as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    render(
      <ThemeProvider>
        <ToastProvider>
          <MemoryRouter>
            <AdminDashboardPage />
          </MemoryRouter>
        </ToastProvider>
      </ThemeProvider>
    );

    const accessTab = await screen.findByRole("button", { name: "Whitelist & Blocklist" });
    fireEvent.click(accessTab);

    const textarea = await screen.findByLabelText(/Domain Whitelist/i);
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe("@econ.du.ac.bd"));

    fireEvent.change(textarea, { target: { value: "@econ.du.ac.bd\n" } });
    expect((textarea as HTMLTextAreaElement).value).toBe("@econ.du.ac.bd\n");
  });
});
