import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

const directoryPattern = /^data-export-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const activeDirectories = new Set<string>();

function deleteDirectory(directory: Directory) {
  try { if (directory.exists) directory.delete(); } catch { /* Retry cleanup on the next launch. */ }
}

export function cleanInterruptedDataExports() {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof Directory && directoryPattern.test(entry.name) && !activeDirectories.has(entry.name)) {
        deleteDirectory(entry);
      }
    }
  } catch { /* The cache directory may be unavailable at launch. */ }
}

export async function withDataExportFile(handleFile: (file: File) => Promise<void>) {
  const name = `data-export-${randomUUID()}`;
  const directory = new Directory(Paths.cache, name);
  activeDirectories.add(name);
  try {
    directory.create();
    const file = new File(directory, 'how-u-liking-data.zip');
    file.create();
    await handleFile(file);
  } finally {
    activeDirectories.delete(name);
    deleteDirectory(directory);
  }
}
