export interface DroppedFileEntry {
  file: File;
  relativePath: string;
}

async function readDirectoryAllEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function walkEntry(
  entry: FileSystemEntry,
  prefix: string,
  out: DroppedFileEntry[]
): Promise<void> {
  if (entry.isFile) {
    try {
      const file = await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file(resolve, reject);
      });
      out.push({
        file,
        relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
      });
    } catch {
      // Skip unreadable virtual file entries without aborting remaining dropped files
    }
    return;
  }

  if (entry.isDirectory) {
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children = await readDirectoryAllEntries(reader);
    for (const child of children) {
      await walkEntry(child, nextPrefix, out);
    }
  }
}

export async function extractDroppedEntries(
  dataTransfer: DataTransfer
): Promise<DroppedFileEntry[]> {
  // CRITICAL: Snapshot every FileSystemEntry and File synchronously BEFORE any `await`.
  // Chromium / Firefox clear DataTransferItemList as soon as the synchronous drop turn yields,
  // which previously caused only the first dropped file to be read.
  const rawItems = Array.from(dataTransfer.items || []);
  const fallbackFiles = Array.from(dataTransfer.files || []);

  const syncEntries: FileSystemEntry[] = [];
  const syncDirectFiles: DroppedFileEntry[] = [];

  for (const item of rawItems) {
    if (item.kind && item.kind !== "file") continue;
    const entry =
      typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry) {
      syncEntries.push(entry);
      continue;
    }
    const directFile = typeof item.getAsFile === "function" ? item.getAsFile() : null;
    if (directFile) {
      syncDirectFiles.push({
        file: directFile,
        relativePath:
          (directFile as File & { webkitRelativePath?: string }).webkitRelativePath ||
          directFile.name,
      });
    }
  }

  const results: DroppedFileEntry[] = [...syncDirectFiles];
  let hadDirectoryEntry = false;

  if (syncEntries.length > 0) {
    for (const entry of syncEntries) {
      if (entry.isDirectory) hadDirectoryEntry = true;
      await walkEntry(entry, "", results);
    }
  }

  // Reconcile any top-level dropped files that DataTransfer.files captured
  // in case a browser returned null from webkitGetAsEntry() for a specific file type.
  if (fallbackFiles.length > 0 && !hadDirectoryEntry) {
    const seen = new Set(
      results.map(
        (r) => `${r.relativePath}:${r.file.size}:${r.file.lastModified}`
      )
    );
    for (const file of fallbackFiles) {
      const relativePath =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name;
      const key = `${relativePath}:${file.size}:${file.lastModified}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push({ file, relativePath });
      }
    }
  }

  if (results.length > 0) return results;

  return fallbackFiles.map((file) => ({
    file,
    relativePath:
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }));
}
