import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "../src/api/client";
import * as uploaderMod from "../src/api/resumableUploader";
import { MoveModal } from "../src/components/drive/MoveModal";
import { ItemList } from "../src/components/drive/ItemList";
import { MobileDrawer } from "../src/components/layout/MobileDrawer";
import { ImageSvgViewer } from "../src/components/preview/ImageSvgViewer";
import { MediaPlayer } from "../src/components/preview/MediaPlayer";
import { PdfViewer } from "../src/components/preview/PdfViewer";
import { TextCodeViewer } from "../src/components/preview/TextCodeViewer";
import { ZipViewer } from "../src/components/preview/ZipViewer";
import { AuthProvider } from "../src/context/AuthContext";
import { ThemeProvider } from "../src/context/ThemeContext";
import { ToastProvider } from "../src/context/ToastContext";
import { TransferProvider, useTransfer } from "../src/context/TransferContext";
import { AdminDashboardPage } from "../src/pages/AdminDashboardPage";
import type { DriveItem } from "../src/types/api";

describe("Stabilization pass frontend guarantees", () => {
  it("shows an error state instead of rendering JSON errors in TextCodeViewer, ZipViewer, and ImageSvgViewer", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        new Response(JSON.stringify({ error: "Access denied" }), { status: 403 })
      );

    render(
      <ThemeProvider>
        <ToastProvider>
          <TextCodeViewer url="https://airshare-api.example.workers.dev/api/files/f1/stream" isMarkdown={false} />
          <ZipViewer url="https://airshare-api.example.workers.dev/api/files/f2/stream" />
          <ImageSvgViewer url="https://airshare-api.example.workers.dev/api/files/f3/stream" name="diagram.svg" isSvg={true} />
        </ToastProvider>
      </ThemeProvider>
    );

    const alerts = await screen.findAllByRole("alert");
    expect(alerts.length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText(/Access denied/).length).toBeGreaterThanOrEqual(3);
    fetchSpy.mockRestore();
  });

  it("cancels mobile long-press context menu when user scrolls (onTouchMove)", async () => {
    vi.useFakeTimers();
    try {
      const onContext = vi.fn();
      const item: DriveItem = {
        driveId: "f1",
        name: "Notes.pdf",
        extension: "pdf",
        mimeType: "application/pdf",
        isFolder: false,
        parentId: "root",
        driveSpaceId: null,
        sizeBytes: 100,
        md5Checksum: null,
        createdTime: Date.now(),
        modifiedTime: Date.now(),
        uploadedBy: "alice@econ.du.ac.bd",
        isTrashed: false,
        trashedBy: null,
        trashedAt: null,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: Date.now(),
        starred: false,
        publicShareLink: null,
      };

      const scrollEl = document.createElement("div");
      Object.defineProperty(scrollEl, "clientHeight", { value: 600, configurable: true });
      const scrollRef = { current: scrollEl };
      render(
        <ItemList
          items={[item]}
          selectedIds={new Set()}
          focusedId={null}
          scrollElementRef={scrollRef}
          onItemClick={vi.fn()}
          onItemDoubleClick={vi.fn()}
          onItemContextMenu={onContext}
          onToggleStar={vi.fn()}
          onDropMove={vi.fn()}
        />
      );

      const row = screen.getByRole("row");
      fireEvent.touchStart(row, { touches: [{ clientX: 50, clientY: 50 }] });
      fireEvent.touchMove(row, { touches: [{ clientX: 50, clientY: 90 }] });
      vi.advanceTimersByTime(600);

      expect(onContext).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("resets MoveModal browseFolderId back to root when reopened", async () => {
    const listMock = vi.fn().mockImplementation(async (folderId: string) => ({
      folderId,
      rootFolderId: "root",
      breadcrumbs:
        folderId === "root"
          ? [{ id: "root", name: "AirShare" }]
          : [
              { id: "root", name: "AirShare" },
              { id: "sub_1", name: "Subfolder" },
            ],
      items: [
        {
          driveId: "sub_1",
          name: "Subfolder",
          extension: "",
          mimeType: "application/vnd.google-apps.folder",
          isFolder: true,
          parentId: "root",
          driveSpaceId: null,
          sizeBytes: 0,
          md5Checksum: null,
          createdTime: 1,
          modifiedTime: 1,
          uploadedBy: "a@eccdu.com",
          isTrashed: false,
          trashedBy: null,
          trashedAt: null,
          webViewLink: null,
          webContentLink: null,
          thumbnailLink: null,
          hasThumbnail: false,
          syncedAt: 1,
          starred: false,
          publicShareLink: null,
        },
      ],
      total: 1,
      limit: 200,
      offset: 0,
      totalStorageUsedBytes: 0,
    }));

    const AuthCtxMod = await import("../src/context/AuthContext");
    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      api: { listFolderChildren: listMock },
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    const { rerender } = render(
      <MoveModal items={[]} open={true} onClose={vi.fn()} onMove={vi.fn()} />
    );

    const subfolderBtn = await screen.findByRole("button", { name: "Subfolder" });
    fireEvent.click(subfolderBtn);
    await waitFor(() => expect(listMock).toHaveBeenCalledWith("sub_1", expect.anything()));

    rerender(<MoveModal items={[]} open={false} onClose={vi.fn()} onMove={vi.fn()} />);
    rerender(<MoveModal items={[]} open={true} onClose={vi.fn()} onMove={vi.fn()} />);

    await waitFor(() => {
      const lastCall = listMock.mock.calls[listMock.mock.calls.length - 1];
      expect(lastCall?.[0]).toBe("root");
    });
  });

  it("exposes uploadChunkBytes in System Settings and self-service password change in Admin Dashboard", async () => {
    const changeOwnPassword = vi.fn().mockResolvedValue(undefined);
    const updateSystem = vi.fn().mockResolvedValue({
      apiPublicUrl: "https://airshare-api.example.workers.dev",
      allowedOrigins: ["https://eccdu.github.io"],
      sessionDays: 90,
      trashRetentionDays: 30,
      uploadChunkBytes: 16 * 1024 * 1024,
      rateLimitPerMin: 180,
    });

    const AuthCtxMod = await import("../src/context/AuthContext");
    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      api: {
        getAdminStats: vi.fn().mockResolvedValue({
          totalUsers: 1,
          totalAdmins: 1,
          storageUsedBytes: 0,
          totalFiles: 0,
          totalFolders: 0,
          uploadsToday: 0,
          downloadsToday: 0,
          mostActiveUsers: [],
        }),
        getAdminAuditLogs: vi.fn().mockResolvedValue({ logs: [], total: 0 }),
        getAdminAccess: vi.fn().mockResolvedValue({
          domainWhitelist: ["@econ.du.ac.bd"],
          userWhitelist: [],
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
          rootFolderId: "root",
          allowedRootFolderName: "AirShare",
          driveId: null,
        }),
        getAdminSystemConfig: vi.fn().mockResolvedValue({
          apiPublicUrl: "https://airshare-api.example.workers.dev",
          allowedOrigins: ["https://eccdu.github.io"],
          sessionDays: 90,
          trashRetentionDays: 30,
          uploadChunkBytes: 8 * 1024 * 1024,
          rateLimitPerMin: 180,
        }),
        updateAdminSystemConfig: updateSystem,
        changeOwnAdminPassword: changeOwnPassword,
      },
      adminRole: "super_admin",
      isAdminVerified: true,
      clearAdminSession: vi.fn(),
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    render(
      <ThemeProvider>
        <ToastProvider>
          <MemoryRouter>
            <AdminDashboardPage />
          </MemoryRouter>
        </ToastProvider>
      </ThemeProvider>
    );

    const sysTab = await screen.findByRole("button", { name: "System Settings" });
    fireEvent.click(sysTab);
    expect(await screen.findByLabelText(/Upload Chunk Size/i)).toBeInTheDocument();

    const secTab = await screen.findByRole("button", { name: "My Security" });
    fireEvent.click(secTab);
    expect(await screen.findByLabelText(/Current password/i)).toBeInTheDocument();
  });

  it("provides a mobile view-mode switcher inside MobileDrawer", async () => {
    const onViewModeChange = vi.fn();
    const onClose = vi.fn();
    const AuthCtxMod = await import("../src/context/AuthContext");
    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      api: {},
      user: { email: "alice@econ.du.ac.bd", name: "Alice", avatarUrl: "", role: "user" },
      logout: vi.fn(),
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    render(
      <ThemeProvider>
        <ToastProvider>
          <MemoryRouter>
            <MobileDrawer
              open={true}
              onClose={onClose}
              onNewFolder={vi.fn()}
              onUploadFiles={vi.fn()}
              onUploadFolder={vi.fn()}
              storageUsedBytes={1024}
              viewMode="grid"
              onViewModeChange={onViewModeChange}
            />
          </MemoryRouter>
        </ToastProvider>
      </ThemeProvider>
    );

    const listBtn = screen.getByRole("button", { name: "List view" });
    fireEvent.click(listBtn);
    expect(onViewModeChange).toHaveBeenCalledWith("list");
    expect(onClose).toHaveBeenCalled();
  });

  it("removes skipped duplicate uploads cleanly and preserves overwrite mode in TransferProvider", async () => {
    const completeUpload = vi.fn().mockResolvedValue({});
    const createUploadSession = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(409, "Conflict", {
          conflict: true,
          canOverwrite: true,
          existingFile: { driveId: "old_1", name: "dup.txt" },
        })
      );

    const AuthCtxMod = await import("../src/context/AuthContext");
    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      api: { createUploadSession, completeUpload },
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    const uploadSpy = vi
      .spyOn(uploaderMod, "uploadFileResumable")
      .mockImplementationOnce(async ({ requestSession }) => {
        await requestSession();
        return { driveId: "should_not_run", mode: "create" };
      })
      .mockResolvedValueOnce({ driveId: "resumed_overwritten_1", mode: "overwrite" });

    function Harness() {
      const { tasks, conflictPrompt, enqueueUploads } = useTransfer();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              enqueueUploads(
                [
                  { file: new File(["a"], "dup.txt"), relativePath: "dup.txt" },
                  { file: new File(["b"], "report.txt"), relativePath: "report.txt" },
                ],
                "root"
              )
            }
          >
            Start
          </button>
          {conflictPrompt && (
            <button
              type="button"
              onClick={() => conflictPrompt.resolve({ policy: "skip", applyAll: false })}
            >
              ConfirmSkip
            </button>
          )}
          <div data-testid="task-count">{tasks.length}</div>
          <div data-testid="statuses">{tasks.map((t) => `${t.fileName}:${t.status}`).join(",")}</div>
        </div>
      );
    }

    render(
      <ToastProvider>
        <TransferProvider>
          <Harness />
        </TransferProvider>
      </ToastProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const skipBtn = await screen.findByRole("button", { name: "ConfirmSkip" });
    fireEvent.click(skipBtn);

    await waitFor(() => {
      expect(screen.getByTestId("statuses")).toHaveTextContent("report.txt:completed");
    });
    expect(screen.getByTestId("task-count")).toHaveTextContent("1");
    expect(completeUpload).toHaveBeenCalledWith({
      driveId: "resumed_overwritten_1",
      parentId: "root",
      mode: "overwrite",
    });

    uploadSpy.mockRestore();
  });

  it("does not perform network requests when ApiClient baseUrl is unconfigured", async () => {
    const fetchSpy = vi.fn();
    const client = new ApiClient({
      baseUrl: "",
      fetchFn: fetchSpy as unknown as typeof fetch,
      getAuth: () => ({ accessToken: null, refreshToken: null, csrfToken: null }),
      setAuth: vi.fn(),
      clearAuth: vi.fn(),
    });

    expect(client.isConfigured()).toBe(false);
    expect(await client.refreshSession()).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders Google-Drive-style PDF viewer toolbar and custom video player without crossOrigin credential lockouts", async () => {
    const AuthCtxMod = await import("../src/context/AuthContext");
    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      api: {
        listFolderChildren: vi.fn().mockResolvedValue({ items: [] }),
        createStreamTicket: vi.fn().mockResolvedValue("fresh-ticket"),
        buildStreamUrl: vi.fn().mockReturnValue("https://airshare-api.example.workers.dev/api/files/v1/stream?st=fresh-ticket"),
      },
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    const sampleVideo: DriveItem = {
      driveId: "v1",
      name: "PROMO.mp4",
      extension: "mp4",
      mimeType: "video/mp4",
      isFolder: false,
      parentId: "root",
      driveSpaceId: null,
      sizeBytes: 458707271,
      md5Checksum: null,
      createdTime: Date.now(),
      modifiedTime: Date.now(),
      uploadedBy: "inboxashikulislam@gmail.com",
      isTrashed: false,
      trashedBy: null,
      trashedAt: null,
      webViewLink: null,
      webContentLink: null,
      thumbnailLink: null,
      hasThumbnail: false,
      syncedAt: Date.now(),
      starred: false,
      publicShareLink: null,
    };

    const { container } = render(
      <ThemeProvider>
        <ToastProvider>
          <PdfViewer url="https://airshare-api.example.workers.dev/api/files/p1/stream?st=t1" />
          <MediaPlayer
            item={sampleVideo}
            url="https://airshare-api.example.workers.dev/api/files/v1/stream?st=t2"
            downloadUrl="https://airshare-api.example.workers.dev/api/files/v1/stream?st=t2&download=1"
            isVideo={true}
          />
        </ToastProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("toolbar", { name: "PDF viewer controls" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle page thumbnails" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Print PDF" })).toBeInTheDocument();
    expect((screen.getByRole("combobox", { name: "PDF zoom preset" }) as HTMLSelectElement).value).toBe("100");
    expect(screen.getByRole("slider", { name: "Video progress" })).toBeInTheDocument();

    const settingsBtn = screen.getByRole("button", { name: "Playback settings" });
    fireEvent.click(settingsBtn);
    const qualityMenuBtn = await screen.findByRole("menuitem", { name: "Open quality settings" });
    fireEvent.click(qualityMenuBtn);
    expect(await screen.findByRole("menuitemradio", { name: /Original/ })).toBeInTheDocument();

    const videoEl = container.querySelector("video");
    expect(videoEl).not.toBeNull();
    expect(videoEl?.getAttribute("crossOrigin")).toBeNull();

    // Error state displays actionable recovery alert instead of dead silent 0:00 player
    fireEvent.error(videoEl!);
    expect(await screen.findByRole("button", { name: "Reload stream" })).toBeInTheDocument();
  });

  it("streams real transcoded 360p rendition directly when preferred and supports pointer-drag scrubbing", async () => {
    const memStore = new Map<string, string>([["airshare_video_quality", "360p"]]);
    const originalStorage = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => memStore.set(k, v),
        removeItem: (k: string) => memStore.delete(k),
      },
    });
    try {
      const createStreamTicket = vi.fn(async (id: string) => `ticket-for-${id}`);
      const buildStreamUrl = vi.fn(
        (id: string, ticket: string) =>
          `https://airshare-api.example.workers.dev/api/files/${id}/stream?st=${ticket}`
      );

      const AuthCtxMod = await import("../src/context/AuthContext");
      vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
        api: {
          listFolderChildren: vi.fn().mockResolvedValue({ items: [] }),
          getVideoRenditions: vi.fn().mockResolvedValue({
            sourceDriveId: "v_promo",
            autoTranscodeConfigured: true,
            job: {
              sourceDriveId: "v_promo",
              sourceModifiedTime: Date.now(),
              status: "ready",
              sourceWidth: 1920,
              sourceHeight: 1080,
              durationSec: 209,
              errorMessage: null,
              requestedBy: "github-actions",
              updatedAt: Date.now(),
            },
            renditions: [
              {
                quality: "720p",
                driveId: "rend_720p",
                width: 1280,
                height: 720,
                sizeBytes: 65_000_000,
                bitrateKbps: 2480,
                durationSec: 209,
                updatedAt: Date.now(),
              },
              {
                quality: "360p",
                driveId: "rend_360p",
                width: 640,
                height: 360,
                sizeBytes: 18_000_000,
                bitrateKbps: 688,
                durationSec: 209,
                updatedAt: Date.now(),
              },
            ],
          }),
          createStreamTicket,
          buildStreamUrl,
        },
      } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

      const sampleVideo: DriveItem = {
        driveId: "v_promo",
        name: "PROMO.mp4",
        extension: "mp4",
        mimeType: "video/mp4",
        isFolder: false,
        parentId: "root",
        driveSpaceId: null,
        sizeBytes: 458_707_271,
        md5Checksum: null,
        createdTime: Date.now(),
        modifiedTime: Date.now(),
        uploadedBy: "inboxashikulislam@gmail.com",
        isTrashed: false,
        trashedBy: null,
        trashedAt: null,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: Date.now(),
        starred: false,
        publicShareLink: null,
      };

      const { container } = render(
        <ThemeProvider>
          <ToastProvider>
            <MediaPlayer
              item={sampleVideo}
              url="https://airshare-api.example.workers.dev/api/files/v_promo/stream?st=orig"
              isVideo={true}
            />
          </ToastProvider>
        </ThemeProvider>
      );

      // Must open directly on rend_360p without touching the 458 MB original stream
      await waitFor(() => {
        const videoEl = container.querySelector("video");
        expect(videoEl?.getAttribute("src")).toContain("/api/files/rend_360p/stream");
      });

      // 1-click quality pill displays active 360p and opens quality list showing real data savings
      const pillBtn = screen.getByRole("button", { name: "Current quality: 360p" });
      fireEvent.click(pillBtn);
      expect(await screen.findByRole("menuitemradio", { name: /360p.*-96%/ })).toBeInTheDocument();

      // Pointer drag scrub commits cleanly to exact target time
      const videoEl = container.querySelector("video") as HTMLVideoElement;
      Object.defineProperty(videoEl, "duration", { value: 200, configurable: true });
      fireEvent.loadedMetadata(videoEl);

      const slider = screen.getByRole("slider", { name: "Video progress" });
      vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
        left: 0,
        width: 200,
        top: 0,
        height: 18,
        right: 200,
        bottom: 18,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      const dispatchPointer = (type: string, clientX: number) => {
        const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
        Object.defineProperty(evt, "pointerId", { value: 1 });
        Object.defineProperty(evt, "pointerType", { value: "mouse" });
        fireEvent(slider, evt);
      };

      dispatchPointer("pointerdown", 50);
      dispatchPointer("pointermove", 120);
      dispatchPointer("pointerup", 120);
      expect(videoEl.currentTime).toBe(120);
    } finally {
      if (originalStorage) {
        Object.defineProperty(window, "localStorage", originalStorage);
      }
    }
  });

  it("extracts all dropped mixed-type files even when browser clears DataTransfer items after the first await", async () => {
    const { extractDroppedEntries } = await import("../src/hooks/useExternalDrop");

    const droppedFiles = [
      new File(["%PDF-1.4"], "report.pdf", { type: "application/pdf" }),
      new File(["PNGDATA"], "banner.png", { type: "image/png" }),
      new File(["MP4DATA"], "clip.mp4", { type: "video/mp4" }),
      new File(["PPTXDATA"], "slides.pptx", {
        type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      }),
    ];

    // Simulate Chromium clearing DataTransferItemList on the next microtask after synchronous drop turn
    let cleared = false;
    queueMicrotask(() => {
      cleared = true;
    });

    const mockItems = droppedFiles.map((file) => ({
      kind: "file",
      webkitGetAsEntry: () => {
        if (cleared) return null;
        return {
          isFile: true,
          isDirectory: false,
          name: file.name,
          file: (cb: (f: File) => void) => {
            Promise.resolve().then(() => cb(file));
          },
        };
      },
      getAsFile: () => (cleared ? null : file),
    }));

    const fakeDataTransfer = {
      items: mockItems,
      files: droppedFiles,
    } as unknown as DataTransfer;

    const extracted = await extractDroppedEntries(fakeDataTransfer);
    expect(extracted.map((e) => e.file.name)).toEqual([
      "report.pdf",
      "banner.png",
      "clip.mp4",
      "slides.pptx",
    ]);
  });

  it("renders live upload and download speed meters in TransferTray and shows Google Drive button beside Admin Panel", async () => {
    const { TransferTray } = await import("../src/components/transfer/TransferTray");
    const { TopBar } = await import("../src/components/layout/TopBar");
    const AuthCtxMod = await import("../src/context/AuthContext");

    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      user: {
        email: "inboxashikulislam@gmail.com",
        name: "Ashikul",
        avatarUrl: "",
        role: "super_admin",
      },
      logout: vi.fn(),
      api: {
        createStreamTicket: vi.fn().mockResolvedValue("dl-ticket"),
        buildStreamUrl: vi.fn().mockReturnValue("https://airshare-api.example.workers.dev/api/files/f1/stream?st=dl-ticket&download=1"),
      },
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-download");
    URL.revokeObjectURL = vi.fn();

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(new Uint8Array(65536), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": "65536",
        },
      })
    );

    function DownloadTrigger() {
      const { startDownload } = useTransfer();
      return (
        <button
          type="button"
          onClick={() =>
            void startDownload({ driveId: "f1", name: "Syllabus.pdf", sizeBytes: 65536 })
          }
        >
          Start Download
        </button>
      );
    }

    try {
      render(
        <ThemeProvider>
          <ToastProvider>
            <TransferProvider>
              <TopBar
                searchQuery=""
                onSearchChange={vi.fn()}
                filtersOpen={false}
                onToggleFilters={vi.fn()}
                viewMode="grid"
                onViewModeChange={vi.fn()}
                sortField="name"
                sortOrder="asc"
                onSortChange={vi.fn()}
                detailsOpen={false}
                onToggleDetails={vi.fn()}
                onRefreshSync={vi.fn()}
                onOpenMobileNav={vi.fn()}
                onOpenAdminPanel={vi.fn()}
              />
              <DownloadTrigger />
              <TransferTray />
            </TransferProvider>
          </ToastProvider>
        </ThemeProvider>
      );

      // Google Drive button appears beside Admin Panel with exact requested folder link
      const driveLink = screen.getByRole("link", { name: "Google Drive" });
      expect(driveLink).toHaveAttribute(
        "href",
        "https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v"
      );
      expect(driveLink).toHaveAttribute("target", "_blank");
      expect(screen.getByRole("button", { name: "Admin Panel" })).toBeInTheDocument();

      // Trigger tracked download -> TransferTray displays both Upload & Download speed meters + ETA countdowns
      fireEvent.click(screen.getByRole("button", { name: "Start Download" }));
      expect(await screen.findByTestId("upload-speed-meter")).toBeInTheDocument();
      expect(await screen.findByTestId("download-speed-meter")).toBeInTheDocument();
      expect(await screen.findByTestId("upload-eta-countdown")).toBeInTheDocument();
      expect(await screen.findByTestId("download-eta-countdown")).toBeInTheDocument();
      expect(await screen.findByText("Syllabus.pdf")).toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it("calculates cumulative batch ETA across 145 upload files and 145 download files accurately", async () => {
    const { computeCumulativeEtaSeconds } = await import("../src/context/TransferContext");
    const { formatCountdown } = await import("../src/utils/format");

    const now = Date.now();
    // 145 upload files: #1 is 10 MB with 5 MB uploaded (running at 5 MB/s), #2..#145 are 1 MB each queued (144 MB)
    // Total remaining bytes = 5 MB + 144 MB = 149 MB at 5 MB/s = 29.8s + 144 * 0.25s overhead = 65.8s
    const MB = 1024 * 1024;
    const uploadTasks = Array.from({ length: 145 }, (_, idx) => ({
      id: `up-${idx}`,
      direction: "upload" as const,
      fileName: `file-${idx + 1}.pdf`,
      relativePath: `file-${idx + 1}.pdf`,
      targetParentId: "root",
      uploadedBytes: idx === 0 ? 5 * MB : 0,
      totalBytes: idx === 0 ? 10 * MB : 1 * MB,
      speedBytesPerSec: idx === 0 ? 5 * MB : 0,
      etaSeconds: idx === 0 ? 1 : null,
      lastProgressAt: now,
      status: idx === 0 ? ("uploading" as const) : ("queued" as const),
    }));

    const upRes = computeCumulativeEtaSeconds({
      tasks: uploadTasks,
      direction: "upload",
      batchSpeedBytesPerSec: 5 * MB,
      perFileOverheadSec: 0.25,
    });
    expect(upRes.activeCount).toBe(145);
    expect(upRes.remainingBytes).toBe(149 * MB);
    expect(upRes.etaSeconds).toBeCloseTo(149 / 5 + 144 * 0.25, 2);
    expect(formatCountdown(upRes.etaSeconds)).toBe("01:06");

    // Between files (live speed momentarily 0 while next session initializes), persistent batchSpeed prevents ETA flicker
    const transitionTasks = uploadTasks.map((t) => ({ ...t, speedBytesPerSec: 0 }));
    const transitionRes = computeCumulativeEtaSeconds({
      tasks: transitionTasks,
      direction: "upload",
      batchSpeedBytesPerSec: 5 * MB,
      perFileOverheadSec: 0.25,
    });
    expect(transitionRes.etaSeconds).toBeCloseTo(149 / 5 + 144 * 0.25, 2);

    // Same cumulative calculation for 145 queued/active downloads
    const downloadTasks = Array.from({ length: 145 }, (_, idx) => ({
      id: `dl-${idx}`,
      direction: "download" as const,
      fileName: `doc-${idx + 1}.pdf`,
      driveId: `d-${idx}`,
      relativePath: `doc-${idx + 1}.pdf`,
      targetParentId: "",
      uploadedBytes: idx === 0 ? 2 * MB : 0,
      totalBytes: 4 * MB,
      speedBytesPerSec: idx === 0 ? 10 * MB : 0,
      etaSeconds: idx === 0 ? 0.2 : null,
      lastProgressAt: now,
      status: idx === 0 ? ("downloading" as const) : ("queued" as const),
    }));

    const dlRes = computeCumulativeEtaSeconds({
      tasks: downloadTasks,
      direction: "download",
      batchSpeedBytesPerSec: 10 * MB,
      perFileOverheadSec: 0.2,
    });
    expect(dlRes.activeCount).toBe(145);
    expect(dlRes.remainingBytes).toBe((145 * 4 - 2) * MB);
    expect(dlRes.etaSeconds).toBeCloseTo(578 / 10 + 144 * 0.2, 2);
    expect(formatCountdown(dlRes.etaSeconds)).toBe("01:27");
    expect(formatCountdown(3912)).toBe("1:05:12");
    expect(formatCountdown(null)).toBe("--:--");
  });

  it("supports multi-select Ctrl+A + right-click Delete forever / Restore in Trash and batch Star/Download across Drive & Starred", async () => {
    const { MemoryRouter, Route, Routes } = await import("react-router-dom");
    const { ClipboardProvider } = await import("../src/context/ClipboardContext");
    const { DriveWorkspace } = await import("../src/components/drive/DriveWorkspace");
    const { ContextMenu } = await import("../src/components/drive/ContextMenu");
    const AuthCtxMod = await import("../src/context/AuthContext");

    const now = Date.now();
    const makeItem = (overrides: Partial<DriveItem> & { driveId: string; name: string }): DriveItem => ({
      extension: overrides.isFolder ? "" : "pdf",
      mimeType: overrides.isFolder ? "application/vnd.google-apps.folder" : "application/pdf",
      isFolder: false,
      parentId: "root",
      driveSpaceId: null,
      sizeBytes: overrides.isFolder ? 0 : 1024,
      md5Checksum: null,
      createdTime: now,
      modifiedTime: now,
      uploadedBy: "inboxashikulislam@gmail.com",
      isTrashed: false,
      trashedBy: null,
      trashedAt: null,
      webViewLink: null,
      webContentLink: null,
      thumbnailLink: null,
      hasThumbnail: false,
      syncedAt: now,
      starred: false,
      publicShareLink: null,
      ...overrides,
    });

    const trashedFolder = makeItem({
      driveId: "tf_1",
      name: "Old Folder",
      isFolder: true,
      isTrashed: true,
      trashedBy: "inboxashikulislam@gmail.com",
    });
    const trashedChild = makeItem({
      driveId: "tf_child",
      name: "Nested.pdf",
      parentId: "tf_1",
      isTrashed: true,
      trashedBy: "inboxashikulislam@gmail.com",
    });
    const trashedStandalone = makeItem({
      driveId: "t_2",
      name: "Report.pdf",
      isTrashed: true,
      trashedBy: "inboxashikulislam@gmail.com",
    });
    const trashedStandalone2 = makeItem({
      driveId: "t_3",
      name: "Photo.png",
      extension: "png",
      mimeType: "image/png",
      isTrashed: true,
      trashedBy: "inboxashikulislam@gmail.com",
    });

    const permanentDeleteItem = vi.fn().mockResolvedValue(undefined);
    const restoreTrashItem = vi.fn().mockResolvedValue(undefined);
    const setStarred = vi.fn().mockResolvedValue(undefined);

    const mockAuthVal = {
      user: {
        email: "inboxashikulislam@gmail.com",
        name: "Ashikul",
        avatarUrl: "",
        role: "super_admin" as const,
      },
      logout: vi.fn(),
      api: {
        listTrash: vi.fn().mockResolvedValue({
          items: [trashedFolder, trashedChild, trashedStandalone, trashedStandalone2],
          total: 4,
          totalStorageUsedBytes: 3072,
        }),
        listStarred: vi.fn().mockResolvedValue({
          items: [
            makeItem({ driveId: "s_1", name: "StarA.pdf", starred: true }),
            makeItem({ driveId: "s_2", name: "StarB.pdf", starred: true }),
          ],
          total: 2,
          totalStorageUsedBytes: 2048,
        }),
        permanentDeleteItem,
        restoreTrashItem,
        setStarred,
        syncNow: vi.fn().mockResolvedValue({ upserted: 0, removed: 0 }),
      },
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>;

    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue(mockAuthVal);

    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, value: 600 });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 1024 });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 600 });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 1024 });
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ width: 1024, height: 600, top: 0, left: 0, bottom: 600, right: 1024, x: 0, y: 0, toJSON: () => ({}) });

    try {
      // 1. Trash: Ctrl+A selects all 4 items -> right-click any item -> "Delete forever (4)" deletes all top-level items (skipping redundant child of deleted folder)
      const { unmount } = render(
        <ThemeProvider>
          <ToastProvider>
            <ClipboardProvider>
              <TransferProvider>
                <MemoryRouter initialEntries={["/trash"]}>
                  <Routes>
                    <Route
                      path="/trash"
                      element={
                        <DriveWorkspace
                          mode="trash"
                          onOpenPreview={vi.fn()}
                          onOpenAdminPanel={vi.fn()}
                        />
                      }
                    />
                  </Routes>
                </MemoryRouter>
              </TransferProvider>
            </ClipboardProvider>
          </ToastProvider>
        </ThemeProvider>
      );

      const firstRow = await screen.findByText("Old Folder");
      fireEvent.keyDown(window, { key: "a", ctrlKey: true });
      expect(await screen.findByText("4 selected")).toBeInTheDocument();

      fireEvent.contextMenu(firstRow);
      const delForeverBtn = await screen.findByRole("button", { name: "Delete forever (4)" });
      fireEvent.click(delForeverBtn);

      await waitFor(() => {
        expect(permanentDeleteItem).toHaveBeenCalledTimes(3);
      });
      expect(permanentDeleteItem).toHaveBeenCalledWith("tf_1");
      expect(permanentDeleteItem).toHaveBeenCalledWith("t_2");
      expect(permanentDeleteItem).toHaveBeenCalledWith("t_3");
      // Child inside tf_1 is deduplicated because deleting tf_1 already removes tf_child
      expect(permanentDeleteItem).not.toHaveBeenCalledWith("tf_child");

      // 2. Trash: Ctrl+A -> right-click -> "Restore (4)" restores all top-level items at once
      fireEvent.keyDown(window, { key: "a", ctrlKey: true });
      fireEvent.contextMenu(await screen.findByText("Report.pdf"));
      const restoreBtn = await screen.findByRole("button", { name: "Restore (4)" });
      fireEvent.click(restoreBtn);

      await waitFor(() => {
        expect(restoreTrashItem).toHaveBeenCalledTimes(3);
      });
      unmount();

      // 3. Starred: Ctrl+A -> right-click -> "Remove Star (2)" unstars BOTH items
      const starredRender = render(
        <ThemeProvider>
          <ToastProvider>
            <ClipboardProvider>
              <TransferProvider>
                <MemoryRouter initialEntries={["/starred"]}>
                  <Routes>
                    <Route
                      path="/starred"
                      element={
                        <DriveWorkspace
                          mode="starred"
                          onOpenPreview={vi.fn()}
                          onOpenAdminPanel={vi.fn()}
                        />
                      }
                    />
                  </Routes>
                </MemoryRouter>
              </TransferProvider>
            </ClipboardProvider>
          </ToastProvider>
        </ThemeProvider>
      );

      const starA = await screen.findByText("StarA.pdf");
      fireEvent.keyDown(window, { key: "a", ctrlKey: true });
      fireEvent.contextMenu(starA);
      const unstarBtn = await screen.findByRole("button", { name: "Remove Star (2)" });
      fireEvent.click(unstarBtn);

      await waitFor(() => {
        expect(setStarred).toHaveBeenCalledWith("s_1", false);
        expect(setStarred).toHaveBeenCalledWith("s_2", false);
      });
      starredRender.unmount();

      // 4. ContextMenu on mixed folder + files multi-selection still shows exact downloadable count and disables single-item-only actions
      const folderItem = makeItem({ driveId: "f_dir", name: "Docs", isFolder: true });
      const file1 = makeItem({ driveId: "f_1", name: "A.pdf" });
      const file2 = makeItem({ driveId: "f_2", name: "B.pdf" });
      const noop = vi.fn();

      render(
        <ContextMenu
          menu={{ x: 20, y: 20, item: folderItem, selectedCount: 3 }}
          selectedItems={[folderItem, file1, file2]}
          isTrashView={false}
          hasClipboard={false}
          userEmail="inboxashikulislam@gmail.com"
          userRole="super_admin"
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

      expect(screen.getByRole("button", { name: "Download (2)" })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: "Move (3)" })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /Delete \(3\)/ })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /Rename/ })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Share" })).toBeDisabled();
    } finally {
      if (origClientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientHeight);
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientWidth);
      if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", origOffsetHeight);
      if (origOffsetWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", origOffsetWidth);
      HTMLElement.prototype.getBoundingClientRect = origRect;
    }
  });

  it("organizes mobile top buttons with Profile popover, moves Admin Panel and Logout into MobileDrawer, and triggers PWA Install App from both desktop and mobile side panes", async () => {
    const { Sidebar } = await import("../src/components/layout/Sidebar");
    const { TopBar } = await import("../src/components/layout/TopBar");
    const { PwaProvider } = await import("../src/context/PwaContext");
    const AuthCtxMod = await import("../src/context/AuthContext");

    const logoutMock = vi.fn().mockResolvedValue(undefined);
    const openAdminMock = vi.fn();
    const closeDrawerMock = vi.fn();
    const toggleDesktopSidebarMock = vi.fn();

    vi.spyOn(AuthCtxMod, "useAuth").mockReturnValue({
      api: {},
      user: {
        email: "inboxashikulislam@gmail.com",
        name: "Ashikul Islam",
        avatarUrl: "",
        role: "super_admin",
      },
      logout: logoutMock,
    } as unknown as ReturnType<typeof AuthCtxMod.useAuth>);

    // 1. TopBar keeps Admin Panel / Sign out / Google Drive desktop-only so mobile top bar stays organized around Menu + Brand + Sort/Sync/Details + Profile
    const topBarView = render(
      <ThemeProvider>
        <ToastProvider>
          <PwaProvider>
            <TopBar
              searchQuery=""
              onSearchChange={vi.fn()}
              filtersOpen={false}
              onToggleFilters={vi.fn()}
              viewMode="grid"
              onViewModeChange={vi.fn()}
              sortField="name"
              sortOrder="asc"
              onSortChange={vi.fn()}
              detailsOpen={false}
              onToggleDetails={vi.fn()}
              onRefreshSync={vi.fn()}
              onOpenMobileNav={vi.fn()}
              desktopSidebarOpen={true}
              onToggleDesktopSidebar={toggleDesktopSidebarMock}
              onOpenAdminPanel={openAdminMock}
            />
          </PwaProvider>
        </ToastProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("button", { name: "Admin Panel" }).className).toContain(
      "desktop-only-control"
    );
    expect(screen.getByRole("button", { name: "Sign out" }).className).toContain(
      "desktop-only-control"
    );
    expect(screen.getByRole("link", { name: "Google Drive" }).className).toContain(
      "desktop-only-control"
    );

    // Desktop 3-line toggle works
    fireEvent.click(screen.getByRole("button", { name: "Collapse side pane" }));
    expect(toggleDesktopSidebarMock).toHaveBeenCalledTimes(1);

    // Profile icon opens account popover
    fireEvent.click(screen.getByRole("button", { name: "Account profile" }));
    expect(await screen.findByText("inboxashikulislam@gmail.com")).toBeInTheDocument();
    expect(screen.getByText("Super Admin")).toBeInTheDocument();
    topBarView.unmount();

    // 2. Mobile 3-line side pane contains Admin Panel, Log out, Google Drive, and Install App
    const mobileView = render(
      <ThemeProvider>
        <ToastProvider>
          <PwaProvider>
            <MemoryRouter>
              <MobileDrawer
                open={true}
                onClose={closeDrawerMock}
                onNewFolder={vi.fn()}
                onUploadFiles={vi.fn()}
                onUploadFolder={vi.fn()}
                storageUsedBytes={2048}
                viewMode="grid"
                onViewModeChange={vi.fn()}
                onOpenAdminPanel={openAdminMock}
              />
            </MemoryRouter>
          </PwaProvider>
        </ToastProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("button", { name: "Install App" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Google Drive" })).toHaveAttribute(
      "href",
      "https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v"
    );

    fireEvent.click(screen.getByRole("button", { name: "Admin Panel" }));
    expect(openAdminMock).toHaveBeenCalledTimes(1);
    expect(closeDrawerMock).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(logoutMock).toHaveBeenCalledTimes(1);
    mobileView.unmount();

    // 3. Desktop 3-line side pane (Sidebar) triggers native beforeinstallprompt and updates to App Installed
    const promptSpy = vi.fn().mockResolvedValue(undefined);
    const desktopView = render(
      <ThemeProvider>
        <ToastProvider>
          <PwaProvider>
            <MemoryRouter>
              <Sidebar
                onNewFolder={vi.fn()}
                onUploadFiles={vi.fn()}
                onUploadFolder={vi.fn()}
                storageUsedBytes={4096}
              />
            </MemoryRouter>
          </PwaProvider>
        </ToastProvider>
      </ThemeProvider>
    );

    const installEvent = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
      platforms: string[];
    };
    installEvent.prompt = promptSpy;
    installEvent.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
    installEvent.platforms = ["web"];
    act(() => {
      window.dispatchEvent(installEvent);
    });

    const installBtn = await screen.findByRole("button", { name: "Install App" });
    fireEvent.click(installBtn);

    await waitFor(() => expect(promptSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "App Installed" })).toBeDisabled();
    desktopView.unmount();
  });
});
