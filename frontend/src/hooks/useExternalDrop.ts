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
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    out.push({
      file,
      relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
    });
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
  const results: DroppedFileEntry[] = [];
  const items = Array.from(dataTransfer.items || []);

  if (items.length > 0 && typeof items[0]?.webkitGetAsEntry === "function") {
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) {
        await walkEntry(entry, "", results);
      }
    }
    if (results.length > 0) return results;
  }

  const files = Array.from(dataTransfer.files || []);
  return files.map((file) => ({
    file,
    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
  }));
}
