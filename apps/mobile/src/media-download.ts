import { File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import type { MediaVariant } from '@howuliking/api-client';
import { fetchMedia } from '@/api';

const cachePrefix = 'hul-media-';
type Download = { controller: AbortController; readers: number; uri: Promise<string>; file: File };
const pending = new Map<string, Download>();

function remove(file: File) {
  try { file.delete(); } catch { /* The file may already have been cleared. */ }
}

export function clearAuthenticatedImageCache() {
  for (const download of pending.values()) download.controller.abort();
  pending.clear();
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && entry.name.startsWith(cachePrefix)) remove(entry);
    }
  } catch { /* Cache storage may be unavailable at launch. */ }
}

// Share the stream and temporary file only while a read is in flight. A later
// mount must recheck access. Each image holds the file until its signal aborts.
export function readMedia(assetId: string, sessionId: string, signal: AbortSignal, variant?: MediaVariant, share?: string) {
  if (signal.aborted) return Promise.reject(signal.reason);
  const key = JSON.stringify([sessionId, assetId, variant, share]);
  let download = pending.get(key);
  if (!download) {
    const controller = new AbortController();
    const file = new File(Paths.cache, `${cachePrefix}${randomUUID()}.jpg`);
    const uri = fetchMedia(assetId, sessionId, controller.signal, variant, share).then(async response => {
      if (!response.ok || controller.signal.aborted) throw new Error('Photo unavailable');
      file.create();
      await response.pipeBodyTo(() => file.writableStream());
      if (controller.signal.aborted) throw new Error('Photo unavailable');
      return file.uri;
    }).catch(error => {
      remove(file);
      throw error;
    }).finally(() => {
      if (pending.get(key)?.controller === controller) pending.delete(key);
    });
    download = { controller, readers: 0, uri, file };
    pending.set(key, download);
  }
  const active = download;
  active.readers++;
  signal.addEventListener('abort', () => {
    if (--active.readers > 0) return;
    if (pending.get(key) === active) {
      pending.delete(key);
      active.controller.abort();
    } else remove(active.file);
  }, { once: true });
  return active.uri;
}
