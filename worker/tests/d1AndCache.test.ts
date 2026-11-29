import { describe, expect, it } from "vitest";
import { CacheStore } from "../src/repositories/cacheStore";
import { D1Repo } from "../src/repositories/d1Repo";
import type { IndexedItem } from "../src/types/domain";
import { createMockCache, createMockD1 } from "./helpers/mockCloudflare";

const ROOT_ID = "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v";

function item(overrides: Partial<IndexedItem> & { driveId: string; name: string; parentId: string }): IndexedItem {
  const now = 1_760_000_000_000;
  return {
    extension: overrides.isFolder ? "" : overrides.name.split(".").pop()?.toLowerCase() ?? "",
    mimeType: overrides.isFolder ? "application/vnd.google-apps.folder" : "application/pdf",
    isFolder: false,
    driveSpaceId: null,
    sizeBytes: overrides.isFolder ? 0 : 1024,
    md5Checksum: null,
    createdTime: now,
    modifiedTime: now,
    uploadedBy: "alice@econ.du.ac.bd",
    isTrashed: false,
    trashedBy: null,
    trashedAt: null,
    webViewLink: `https://drive.google.com/file/d/${overrides.driveId}/view`,
    webContentLink: null,
    thumbnailLink: null,
    hasThumbnail: false,
    syncedAt: now,
    ...overrides,
  };
}

describe("D1Repo immutable drive_id & relational queries", () => {
  it("resolves dynamic breadcrumbs from parent_id chains and reflects renames/moves without breaking references", async () => {
    const { db } = createMockD1();
    const repo = new D1Repo(db);

    await repo.upsertItems([
      item({ driveId: "folder_a", name: "Semester 2", parentId: ROOT_ID, isFolder: true }),
      item({ driveId: "folder_b", name: "Assignments", parentId: "folder_a", isFolder: true }),
      item({ driveId: "folder_c", name: "Presentation", parentId: "folder_b", isFolder: true }),
    ]);

    const initialCrumbs = await repo.getDynamicBreadcrumbs("folder_c", ROOT_ID, "AirShare");
    expect(initialCrumbs).toEqual([
      { id: ROOT_ID, name: "AirShare" },
      { id: "folder_a", name: "Semester 2" },
      { id: "folder_b", name: "Assignments" },
      { id: "folder_c", name: "Presentation" },
    ]);

    // Rename ancestor folder_a by driveId; path updates immediately with zero stale paths
    await repo.upsertItems([
      item({ driveId: "folder_a", name: "Semester 3", parentId: ROOT_ID, isFolder: true }),
    ]);
    const renamedCrumbs = await repo.getDynamicBreadcrumbs("folder_c", ROOT_ID, "AirShare");
    expect(renamedCrumbs.map((c) => c.name)).toEqual([
      "AirShare",
      "Semester 3",
      "Assignments",
      "Presentation",
    ]);
  });

  it("blocks regular-user folder delete when active descendants belong to another user or are pre-existing", async () => {
    const { db } = createMockD1();
    const repo = new D1Repo(db);

    await repo.upsertItems([
      item({ driveId: "f_alice", name: "Coursework", parentId: ROOT_ID, isFolder: true, uploadedBy: "alice@econ.du.ac.bd" }),
      item({ driveId: "f_sub", name: "Shared", parentId: "f_alice", isFolder: true, uploadedBy: "alice@econ.du.ac.bd" }),
      item({ driveId: "doc_bob", name: "Notes.pdf", parentId: "f_sub", uploadedBy: "bob@eccdu.com" }),
      item({ driveId: "doc_legacy", name: "Legacy.pdf", parentId: "f_alice", uploadedBy: null }),
    ]);

    const check = await repo.hasMixedActiveDescendants("f_alice", "alice@econ.du.ac.bd");
    expect(check.hasMixed).toBe(true);
    expect(check.blockingCount).toBe(2);

    // If Bob's and Legacy files are trashed, Alice's folder no longer has active mixed descendants
    await repo.markTrashed(["doc_bob", "doc_legacy"], "admin@eccdu.com", Date.now());
    const afterTrash = await repo.hasMixedActiveDescendants("f_alice", "alice@econ.du.ac.bd");
    expect(afterTrash.hasMixed).toBe(false);
  });

  it("scopes trash per user for regular users and shows cumulative trash for admins", async () => {
    const { db } = createMockD1();
    const repo = new D1Repo(db);

    await repo.upsertItems([
      item({ driveId: "f1", name: "A.pdf", parentId: ROOT_ID, modifiedTime: 1000, uploadedBy: "alice@econ.du.ac.bd", isTrashed: true, trashedBy: "alice@econ.du.ac.bd", trashedAt: 1000 }),
      item({ driveId: "f2", name: "B.pdf", parentId: ROOT_ID, modifiedTime: 2000, uploadedBy: "bob@eccdu.com", isTrashed: true, trashedBy: "bob@eccdu.com", trashedAt: 2000 }),
    ]);

    const aliceTrash = await repo.listTrash({
      userEmail: "alice@econ.du.ac.bd",
      isAdmin: false,
      sortField: "modified",
      sortOrder: "desc",
      limit: 50,
      offset: 0,
    });
    expect(aliceTrash.items.map((x) => x.driveId)).toEqual(["f1"]);

    const adminTrash = await repo.listTrash({
      userEmail: "inboxashikulislam@gmail.com",
      isAdmin: true,
      sortField: "modified",
      sortOrder: "desc",
      limit: 50,
      offset: 0,
    });
    expect(adminTrash.items.map((x) => x.driveId)).toEqual(["f2", "f1"]);
  });

  it("filters search by query, nested folder, extension, owner, and date", async () => {
    const { db } = createMockD1();
    const repo = new D1Repo(db);

    await repo.upsertItems([
      item({ driveId: "sub1", name: "Economics", parentId: ROOT_ID, isFolder: true }),
      item({ driveId: "f_match", name: "Macro Syllabus.pdf", extension: "pdf", parentId: "sub1", uploadedBy: "alice@econ.du.ac.bd", modifiedTime: 5000 }),
      item({ driveId: "f_other", name: "Macro Data.xlsx", extension: "xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", parentId: ROOT_ID, uploadedBy: "bob@eccdu.com", modifiedTime: 2000 }),
    ]);

    const res = await repo.searchItems({
      query: "macro",
      folderId: "sub1",
      rootFolderId: ROOT_ID,
      extension: "pdf",
      owner: "alice@econ.du.ac.bd",
      dateFrom: 4000,
      dateTo: 6000,
      userEmail: "alice@econ.du.ac.bd",
      sortField: "name",
      sortOrder: "asc",
      limit: 20,
      offset: 0,
    });

    expect(res.items.map((i) => i.driveId)).toEqual(["f_match"]);
  });

  it("tracks per-user stars, audit logs, activity feed, and dashboard statistics", async () => {
    const { db } = createMockD1();
    const repo = new D1Repo(db);

    await repo.upsertUserLogin("alice@econ.du.ac.bd", "Alice", "", "user", 1000);
    await repo.upsertItems([
      item({ driveId: "doc1", name: "Report.pdf", parentId: ROOT_ID, sizeBytes: 4096 }),
    ]);
    await repo.toggleStar("alice@econ.du.ac.bd", "doc1", true);
    const aliceStarred = await repo.listStarred({
      userEmail: "alice@econ.du.ac.bd",
      sortField: "name",
      sortOrder: "asc",
      limit: 20,
      offset: 0,
    });
    expect(aliceStarred.items).toHaveLength(1);

    const bobStarred = await repo.listStarred({
      userEmail: "bob@eccdu.com",
      sortField: "name",
      sortOrder: "asc",
      limit: 20,
      offset: 0,
    });
    expect(bobStarred.items).toHaveLength(0);

    await repo.recordAuditLog({
      userEmail: "alice@econ.du.ac.bd",
      action: "upload",
      targetId: "doc1",
      targetName: "Report.pdf",
      ipAddress: "1.2.3.4",
      userAgent: "Mozilla/5.0",
    });
    await repo.incrementDailyStat("uploads", "alice@econ.du.ac.bd");

    const stats = await repo.getDashboardStats(2);
    expect(stats.totalUsers).toBe(1);
    expect(stats.totalAdmins).toBe(2);
    expect(stats.storageUsedBytes).toBe(4096);
    expect(stats.totalFiles).toBe(1);
    expect(stats.uploadsToday).toBe(1);
    expect(stats.mostActiveUsers[0]?.email).toBe("alice@econ.du.ac.bd");
  });
});

describe("CacheStore versioned Edge Cache", () => {
  it("caches JSON payloads and invalidates cleanly when cacheVersion bumps", async () => {
    const cache = createMockCache();
    const store = new CacheStore("https://airshare-api.example.workers.dev", cache);

    await store.putJson("folder:root", "1", { ok: true }, 30);
    expect(await store.getJson("folder:root", "1")).toEqual({ ok: true });
    expect(await store.getJson("folder:root", "2")).toBeNull();
  });
});
