import JSZip from 'jszip';

export interface VirtualImportedFile {
  virtualPath: string;
  name: string;
  bytes: Uint8Array;
}

async function readEntryRecursively(
  entry: FileSystemEntry,
  prefix = ''
): Promise<VirtualImportedFile[]> {
  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    const file = await new Promise<File>((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const vPath = prefix ? `${prefix}/${file.name}` : file.name;
    if (file.name.toLowerCase().endsWith('.zip')) {
      return unpackZipBytes(bytes, prefix);
    }
    return [{ virtualPath: vPath, name: file.name, bytes }];
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const allEntries: FileSystemEntry[] = [];

    // readEntries returns batches; loop until empty
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) break;
      allEntries.push(...batch);
    }

    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested = await Promise.all(
      allEntries.map((child) => readEntryRecursively(child, nextPrefix))
    );
    return nested.flat();
  }

  return [];
}

export async function unpackZipBytes(
  zipBytes: Uint8Array,
  prefix = ''
): Promise<VirtualImportedFile[]> {
  const zip = await JSZip.loadAsync(zipBytes);
  const out: VirtualImportedFile[] = [];

  for (const [relPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const bytes = new Uint8Array(await entry.async('uint8array'));
    const cleanRel = relPath.replace(/\\/g, '/');
    const name = cleanRel.split('/').pop() || cleanRel;
    out.push({
      virtualPath: prefix ? `${prefix}/${cleanRel}` : cleanRel,
      name,
      bytes,
    });
  }

  return out;
}

export async function collectDroppedItems(dataTransfer: DataTransfer): Promise<VirtualImportedFile[]> {
  const items = dataTransfer.items;
  if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
    const entries: FileSystemEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const entry = items[i].webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
    if (entries.length > 0) {
      const results = await Promise.all(entries.map((e) => readEntryRecursively(e)));
      return results.flat();
    }
  }

  return collectFileList(dataTransfer.files);
}

export async function collectFileList(fileList: FileList): Promise<VirtualImportedFile[]> {
  const out: VirtualImportedFile[] = [];
  for (const file of Array.from(fileList)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (file.name.toLowerCase().endsWith('.zip')) {
      const unpacked = await unpackZipBytes(bytes);
      out.push(...unpacked);
    } else {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      out.push({
        virtualPath: rel.replace(/\\/g, '/'),
        name: file.name,
        bytes,
      });
    }
  }
  return out;
}
